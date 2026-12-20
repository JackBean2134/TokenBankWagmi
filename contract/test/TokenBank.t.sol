// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {Permit2} from "permit2/Permit2.sol";
import {InvalidNonce, SignatureExpired} from "permit2/PermitErrors.sol";
import "../src/CalledToken.sol";
import "../src/TokenBankV2.sol";
import "../src/interfaces/IPermit2.sol";

contract TokenBankTest is Test {
    CalledToken token;
    Permit2 permit2;
    TokenBankV2 bank;

    address alice;
    address bob;
    uint256 constant ALICE_PK = 0xA11CE;
    uint256 constant MINT = 1_000_000 ether;

    bytes32 constant TOKEN_PERMISSIONS_TYPEHASH =
        keccak256("TokenPermissions(address token,uint256 amount)");
    bytes32 constant PERMIT_TRANSFER_FROM_TYPEHASH = keccak256(
        "PermitTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline)TokenPermissions(address token,uint256 amount)"
    );

    function setUp() public {
        alice = vm.addr(ALICE_PK);
        bob = makeAddr("bob");

        // 本地链先部署 Uniswap Permit2
        permit2 = new Permit2();

        vm.prank(alice);
        token = new CalledToken("CalledToken", "CTK", 1_000_000);
        vm.prank(alice);
        bank = new TokenBankV2(address(token), address(permit2));
    }

    // ---------- 辅助函数 ----------

    /// @dev 构造 Permit2 PermitTransferFrom 的 EIP-712 摘要（注意 Permit2 的 domain 没有 version 字段）
    function _permitDigest(
        address spender,
        address tokenAddr,
        uint256 amount,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes32) {
        bytes32 tokenPermissionsHash =
            keccak256(abi.encode(TOKEN_PERMISSIONS_TYPEHASH, tokenAddr, amount));
        bytes32 structHash = keccak256(
            abi.encode(
                PERMIT_TRANSFER_FROM_TYPEHASH,
                tokenPermissionsHash,
                spender,
                nonce,
                deadline
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", permit2.DOMAIN_SEPARATOR(), structHash));
    }

    function _signPermit(
        uint256 ownerPk,
        address spender,
        address tokenAddr,
        uint256 amount,
        uint256 nonce,
        uint256 deadline
    ) internal view returns (bytes memory signature) {
        bytes32 digest = _permitDigest(spender, tokenAddr, amount, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, digest);
        signature = abi.encodePacked(r, s, v);
    }

    function _alicePermit(uint256 amount, uint256 nonce, uint256 deadline)
        internal
        view
        returns (IPermit2.PermitTransferFrom memory)
    {
        return IPermit2.PermitTransferFrom({
            permitted: IPermit2.TokenPermissions({token: address(token), amount: amount}),
            nonce: nonce,
            deadline: deadline
        });
    }

    // ---------- 原有测试 ----------

    // one-step 存款：transferWithCallback 直接完成
    function testDepositWithCallback() public {
        vm.prank(alice);
        token.transferWithCallback(address(bank), 100 ether);

        assertEq(bank.balanceOf(alice), 100 ether);
        assertEq(token.balanceOf(address(bank)), 100 ether);
    }

    // 取款
    function testWithdraw() public {
        vm.prank(alice);
        token.transferWithCallback(address(bank), 100 ether);

        vm.prank(alice);
        bank.withdraw(40 ether);

        assertEq(bank.balanceOf(alice), 60 ether);
        assertEq(token.balanceOf(alice), MINT - 100 ether + 40 ether);
    }

    // 普通 approve + deposit 仍可用
    function testDepositWithApprove() public {
        vm.prank(alice);
        token.approve(address(bank), 50 ether);

        vm.prank(alice);
        bank.deposit(50 ether);

        assertEq(bank.balanceOf(alice), 50 ether);
    }

    // 只有代币合约能触发回调
    function testOnlyTokenCanCallback() public {
        vm.prank(bob);
        vm.expectRevert("TokenBankV2: only token contract");
        bank.tokensReceived(alice, 1 ether);
    }

    // ---------- Permit2 测试 ----------

    // 用户授权 Permit2 后，签名即可存款（可由 relayer 代为提交）
    function testDepositWithPermit2() public {
        vm.prank(alice);
        token.approve(address(permit2), type(uint256).max);

        uint256 amount = 100 ether;
        uint256 nonce = 1;
        uint256 deadline = block.timestamp + 1 hours;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(amount, nonce, deadline);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), amount, nonce, deadline);

        // bob 作为 relayer 提交 alice 的签名，存款仍记入 alice
        vm.prank(bob);
        bank.depositWithPermit2(permit, alice, signature);

        assertEq(bank.balanceOf(alice), amount);
        assertEq(bank.balanceOf(bob), 0);
        assertEq(token.balanceOf(alice), MINT - amount);
        assertEq(token.balanceOf(address(bank)), amount);
    }

    // Permit2 存款后可以正常取款
    function testWithdrawAfterPermit2Deposit() public {
        vm.prank(alice);
        token.approve(address(permit2), type(uint256).max);

        uint256 deadline = block.timestamp + 1 hours;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(100 ether, 7, deadline);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), 100 ether, 7, deadline);

        vm.prank(alice);
        bank.depositWithPermit2(permit, alice, signature);

        vm.prank(alice);
        bank.withdraw(40 ether);

        assertEq(bank.balanceOf(alice), 60 ether);
        assertEq(token.balanceOf(alice), MINT - 60 ether);
    }

    // 同一签名不能重放
    function testPermit2ReplayReverts() public {
        vm.prank(alice);
        token.approve(address(permit2), type(uint256).max);

        uint256 deadline = block.timestamp + 1 hours;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(100 ether, 2, deadline);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), 100 ether, 2, deadline);

        vm.prank(alice);
        bank.depositWithPermit2(permit, alice, signature);

        vm.prank(alice);
        vm.expectRevert(InvalidNonce.selector);
        bank.depositWithPermit2(permit, alice, signature);
    }

    // 签名过期会失败
    function testPermit2ExpiredReverts() public {
        vm.prank(alice);
        token.approve(address(permit2), type(uint256).max);

        uint256 deadline = block.timestamp - 1;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(100 ether, 3, deadline);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), 100 ether, 3, deadline);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SignatureExpired.selector, deadline));
        bank.depositWithPermit2(permit, alice, signature);
    }

    // 未向 Permit2 授权 ERC20 额度时失败
    function testPermit2WithoutApproveReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(100 ether, 4, deadline);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), 100 ether, 4, deadline);

        vm.prank(alice);
        vm.expectRevert();
        bank.depositWithPermit2(permit, alice, signature);
    }

    // permit 中的 token 必须是本银行支持的 token
    function testPermit2InvalidTokenReverts() public {
        CalledToken other = new CalledToken("Other", "OTH", 1_000_000);
        IPermit2.PermitTransferFrom memory permit = IPermit2.PermitTransferFrom({
            permitted: IPermit2.TokenPermissions({token: address(other), amount: 1 ether}),
            nonce: 5,
            deadline: block.timestamp + 1 hours
        });
        bytes memory signature = _signPermit(
            ALICE_PK, address(bank), address(other), 1 ether, 5, permit.deadline
        );

        vm.prank(alice);
        vm.expectRevert(TokenBank.InvalidToken.selector);
        bank.depositWithPermit2(permit, alice, signature);
    }

    // 金额为 0 会失败
    function testPermit2ZeroAmountReverts() public {
        IPermit2.PermitTransferFrom memory permit =
            _alicePermit(0, 6, block.timestamp + 1 hours);
        bytes memory signature =
            _signPermit(ALICE_PK, address(bank), address(token), 0, 6, permit.deadline);

        vm.prank(alice);
        vm.expectRevert(TokenBank.ZeroAmount.selector);
        bank.depositWithPermit2(permit, alice, signature);
    }

    // 签名中的 spender 不是 TokenBank（例如伪造给 bob）会失败
    function testPermit2WrongSpenderReverts() public {
        uint256 deadline = block.timestamp + 1 hours;
        IPermit2.PermitTransferFrom memory permit = _alicePermit(100 ether, 8, deadline);
        // spender 签成 bob，但实际调用 Permit2 的是 TokenBank，签名校验失败
        bytes memory signature =
            _signPermit(ALICE_PK, bob, address(token), 100 ether, 8, deadline);

        vm.prank(alice);
        vm.expectRevert();
        bank.depositWithPermit2(permit, alice, signature);
    }
}
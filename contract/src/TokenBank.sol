// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./interfaces/IPermit2.sol";

interface IERC20 {
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function transfer(address to, uint256 value) external returns (bool);
    function balanceOf(address owner) external view returns (uint256);
}

/**
 * @title TokenBank
 * @dev 一个安全的代币存取合约（tokenbank-v2 的基础版本）。
 * 用户可以存入指定 ERC20 代币（approve + deposit / transferWithCallback / Permit2 签名），之后随时取出。
 */
contract TokenBank {
    IERC20 public immutable token;
    IPermit2 public immutable permit2;

    // 记录每个地址已存入的代币数量
    mapping(address => uint256) public balances;

    // 重入锁
    uint256 private _locked = 1;

    event Deposit(address indexed user, uint256 amount);
    event Permit2Deposit(address indexed user, uint256 amount);
    event Withdraw(address indexed user, uint256 amount);

    error ZeroAmount();
    error InsufficientBalance();
    error InvalidTokenAddress();
    error InvalidPermit2Address();
    error InvalidOwnerAddress();
    error InvalidToken();
    error ReentrantCall();
    error TransferFailed();

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrantCall();
        _locked = 2;
        _;
        _locked = 1;
    }

    /**
     * @dev 构造函数
     * @param _token 支持的 ERC20 代币地址
     * @param _permit2 Uniswap Permit2 合约地址
     */
    constructor(address _token, address _permit2) {
        if (_token == address(0)) revert InvalidTokenAddress();
        if (_permit2 == address(0)) revert InvalidPermit2Address();
        token = IERC20(_token);
        permit2 = IPermit2(_permit2);
    }

    /**
     * @dev 存入代币：要求调用者已 approve 足够额度给本合约
     * @param amount 存入数量
     */
    function deposit(uint256 amount) external virtual nonReentrant {
        if (amount == 0) revert ZeroAmount();

        // 先记录余额再转账，避免任何潜在的重入问题
        balances[msg.sender] += amount;

        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();

        emit Deposit(msg.sender, amount);
    }

    /**
     * @dev 通过 Permit2 签名授权存入代币。
     * 用户只需先向 Permit2 做一次 ERC20 approve，然后对 PermitTransferFrom 做 EIP-712 签名，
     * 任意地址（relayer 或用户自己）都可以带着签名调用本方法完成存款，无需再单独发 approve 交易。
     *
     * @param permitTransfer 用户签名的 Permit2 授权数据（permitted.token / amount / nonce / deadline）
     * @param owner 代币所有者（签名者），存款会记入其账户
     * @param signature 用户对 PermitTransferFrom 的 EIP-712 签名
     */
    function depositWithPermit2(
        IPermit2.PermitTransferFrom calldata permitTransfer,
        address owner,
        bytes calldata signature
    ) external virtual nonReentrant {
        if (permitTransfer.permitted.amount == 0) revert ZeroAmount();
        if (owner == address(0)) revert InvalidOwnerAddress();
        if (permitTransfer.permitted.token != address(token)) revert InvalidToken();

        IPermit2.SignatureTransferDetails memory transferDetails = IPermit2.SignatureTransferDetails({
            to: address(this),
            requestedAmount: permitTransfer.permitted.amount
        });

        // 先更新状态再调用外部合约（若 Permit2 校验失败，整笔交易回滚）
        uint256 amount = permitTransfer.permitted.amount;
        balances[owner] += amount;

        // Permit2 会校验签名（签名中绑定了 spender = 本合约地址）、deadline、nonce，
        // 然后执行 token.transferFrom(owner, address(this), amount)
        permit2.permitTransferFrom(permitTransfer, transferDetails, owner, signature);

        emit Permit2Deposit(owner, amount);
    }

    /**
     * @dev 提取代币
     * @param amount 提取数量
     */
    function withdraw(uint256 amount) external virtual nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (balances[msg.sender] < amount) revert InsufficientBalance();

        // 先更新状态
        balances[msg.sender] -= amount;

        if (!token.transfer(msg.sender, amount)) revert TransferFailed();

        emit Withdraw(msg.sender, amount);
    }

    /**
     * @dev 查询用户在本合约中的存款余额
     */
    function balanceOf(address account) external view returns (uint256) {
        return balances[account];
    }

    /**
     * @dev 本合约持有的代币总量
     */
    function totalDeposits() external view returns (uint256) {
        return token.balanceOf(address(this));
    }
}
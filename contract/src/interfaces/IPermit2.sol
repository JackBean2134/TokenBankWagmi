// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title IPermit2
 * @notice Uniswap Permit2 中 SignatureTransfer 所需的最小接口。
 * 完整实现：https://github.com/Uniswap/permit2
 */
interface IPermit2 {
    /// @notice 被授权的代币与最大可花费数量
    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    /// @notice 用户签名的一次性转账授权
    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice 实际执行转账时的收款方与请求金额
    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    /// @notice 校验签名并转账（spender 即 msg.sender，会参与 EIP-712 签名校验）
    function permitTransferFrom(
        PermitTransferFrom memory permit,
        SignatureTransferDetails calldata transferDetails,
        address owner,
        bytes calldata signature
    ) external;

    /// @notice 查询某个 owner 的 nonce 位图
    function nonceBitmap(address owner, uint256 wordPos) external view returns (uint256);

    /// @notice Permit2 的 EIP-712 域分隔符
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}
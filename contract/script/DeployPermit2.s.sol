// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import {Permit2} from "permit2/Permit2.sol";

/**
 * @title DeployPermit2
 * @dev 只部署 Uniswap Permit2 合约（本地链 / 测试网通用）。
 * 本地 anvil 上首次部署（nonce 0）地址为 0x5FbDB2315678afecb367f032d93F642f64180aa3，
 * 与 Deploy.s.sol 一体化部署时的 Permit2 地址一致。
 *
 * 用法：
 *   forge script script/DeployPermit2.s.sol:DeployPermit2 \
 *     --rpc-url http://127.0.0.1:8545 \
 *     --broadcast
 */
contract DeployPermit2 is Script {
    uint256 constant DEFAULT_ANVIL_KEY =
        0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    function run() external returns (Permit2 permit2) {
        uint256 deployerPrivateKey = vm.envOr("PRIVATE_KEY", DEFAULT_ANVIL_KEY);

        vm.startBroadcast(deployerPrivateKey);
        permit2 = new Permit2();
        vm.stopBroadcast();

        console2.log("Permit2 deployed at:", address(permit2));
    }
}
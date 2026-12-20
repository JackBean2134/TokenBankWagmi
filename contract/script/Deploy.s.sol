// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import {Permit2} from "permit2/Permit2.sol";
import "../src/CalledToken.sol";
import "../src/TokenBankV2.sol";

/**
 * @title Deploy
 * @dev 在本地 anvil（或测试网）依次部署：
 *   1. Permit2（Uniswap 官方源码，本地链上没有官方部署，需要手动部署）
 *   2. CalledToken
 *   3. TokenBankV2（绑定 token 与 Permit2）
 *
 * 用法：
 *   anvil
 *   forge script script/Deploy.s.sol:Deploy \
 *     --rpc-url http://127.0.0.1:8545 \
 *     --broadcast
 *
 * 全新 anvil 上得到的确定性地址：
 *   Permit2     : 0x5FbDB2315678afecb367f032d93F642f64180aa3 (nonce 0)
 *   CalledToken : 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512 (nonce 1)
 *   TokenBankV2 : 0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0 (nonce 2)
 */
contract Deploy is Script {
    // anvil 默认第一个账户私钥
    uint256 constant DEFAULT_ANVIL_KEY =
        0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;

    function run() external {
        uint256 deployerPrivateKey = vm.envOr("PRIVATE_KEY", DEFAULT_ANVIL_KEY);
        // 可选：已通过 DeployPermit2.s.sol 单独部署过 Permit2 时，用 PERMIT2_ADDRESS 复用
        address existingPermit2 = vm.envOr("PERMIT2_ADDRESS", address(0));

        vm.startBroadcast(deployerPrivateKey);

        // 1. 先部署 Permit2（本地链没有 Uniswap 官方部署）
        address permit2Addr;
        if (existingPermit2 == address(0)) {
            Permit2 permit2 = new Permit2();
            permit2Addr = address(permit2);
            console2.log("Permit2 deployed at:", permit2Addr);
        } else {
            permit2Addr = existingPermit2;
            console2.log("Reusing Permit2 at:", permit2Addr);
        }

        // 2. 初始供应量 1,000,000 CTK（18 位精度）
        CalledToken token = new CalledToken("CalledToken", "CTK", 1_000_000);
        console2.log("CalledToken deployed at:", address(token));

        // 3. TokenBankV2 绑定 token 与 Permit2
        TokenBankV2 bank = new TokenBankV2(address(token), permit2Addr);
        console2.log("TokenBankV2 deployed at:", address(bank));

        vm.stopBroadcast();

        console2.log("\n=== Deployment Summary ===");
        console2.log("Permit2     :", permit2Addr);
        console2.log("CalledToken :", address(token));
        console2.log("TokenBankV2 :", address(bank));
        console2.log("Deployer    :", vm.addr(deployerPrivateKey));
    }
}
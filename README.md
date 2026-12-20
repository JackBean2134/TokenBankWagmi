# TokenBankWagmi

参考 [lbc-team/TokenBank](https://github.com/lbc-team/TokenBank) 的 `tokenbank-v2` 与 `tokenbank-permit2` 分支实现的全栈 Demo：

- **CalledToken**：基于 `transferWithCallback` 回调的 ERC20 代币
- **TokenBank / TokenBankV2**：代币银行合约，支持普通 `approve + deposit`、回调一步存款（`transferWithCallback` 无需 approve），以及 **Uniswap Permit2 签名存款**（`depositWithPermit2`）
- **Permit2（本地部署）**：仓库内置 Uniswap 官方 Permit2 源码，本地 anvil 上通过部署脚本先行部署
- **前端（front/）**：wagmi + viem + React + Vite，连接钱包、一步存款、Permit2 签名存款、取款、余额展示，并调用后端 indexer 展示转账记录
- **后端（back_scripts/indexer.js）**：纯 Node 零依赖的链上 `Transfer` 事件索引器，提供 `GET /api/transfers/:address` 查询接口

## 目录结构

```
├── contract/                          # Foundry 智能合约
│   ├── src/
│   │   ├── IERC20TokensReceived.sol       # 回调接口
│   │   ├── CalledToken.sol                # 支持 transferWithCallback 的 ERC20
│   │   ├── TokenBank.sol                  # 基础存取款 + depositWithPermit2
│   │   ├── TokenBankV2.sol                # 回调一步存款版（继承 TokenBank）
│   │   └── interfaces/IPermit2.sol        # Permit2 SignatureTransfer 最小接口
│   ├── lib/
│   │   ├── forge-std/                     # Forge 测试/脚本库
│   │   ├── permit2/                       # Uniswap Permit2 官方源码（本地部署用）
│   │   └── solmate/                       # Permit2 依赖的精简 solmate 源码
│   ├── script/
│   │   ├── Deploy.s.sol                   # 部署 Permit2 → CalledToken → TokenBankV2
│   │   ├── DeployPermit2.s.sol            # 单独部署 Permit2
│   │   └── SimTransfer.s.sol              # 模拟交易（生成转账记录）
│   └── test/TokenBank.t.sol               # 合约测试（含 8 项 Permit2 测试）
├── front/                             # Vite + React + wagmi 前端
│   ├── src/App.tsx                        # 主界面（存款 / Permit2 签名存款 / 取款 / 余额 / 记录）
│   ├── src/wagmi.ts                       # wagmi 配置（anvil 31337）
│   └── src/constants/                     # 合约地址 + ABI
└── back_scripts/
    └── indexer.js                     # 转账记录索引器 + HTTP 查询接口（纯 Node，零依赖）
```

## 快速开始

### 1. 合约构建与测试

```bash
cd contract
forge build        # 编译（Foundry 会自动下载 solc 0.8.24）
forge test         # 12 项测试全部通过
```

### 2. 部署到本地 anvil

先启动本地节点：

```bash
anvil                       # 监听 127.0.0.1:8545，chainId 31337
```

**方式 A：一键部署（推荐）**

`Deploy.s.sol` 会先在 nonce 0 部署 Permit2，再部署 CalledToken 和 TokenBankV2：

```bash
cd contract
forge script script/Deploy.s.sol:Deploy \
  --rpc-url http://127.0.0.1:8545 --broadcast
```

或在仓库根目录执行：

```bash
npm run deploy
```

**方式 B：先单独部署 Permit2，再部署其余合约**

```bash
cd contract

# 第 1 步：单独部署 Permit2（nonce 0）
forge script script/DeployPermit2.s.sol:DeployPermit2 \
  --rpc-url http://127.0.0.1:8545 --broadcast

# 第 2 步：复用已部署的 Permit2，部署 CalledToken 与 TokenBankV2
PERMIT2_ADDRESS=0x5FbDB2315678afecb367f032d93F642f64180aa3 \
forge script script/Deploy.s.sol:Deploy \
  --rpc-url http://127.0.0.1:8545 --broadcast
```

> 两种方式在全新 anvil 上得到相同的确定性地址（见文末「已确认的合约地址」），前端 `front/src/constants/addresses.ts` 已按此填好，无需再手动修改。若不传 `PERMIT2_ADDRESS`，`Deploy.s.sol` 会自动部署一个新的 Permit2。
>
> 部署脚本默认使用 anvil 第一个账户（`0xf39F...92266`），也可通过 `PRIVATE_KEY` 环境变量覆盖。

（可选）跑一次模拟交易，生成存/取款与普通转账记录：

```bash
TOKEN=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512 \
BANK=0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0 \
forge script script/SimTransfer.s.sol:SimTransfer \
  --rpc-url http://127.0.0.1:8545 --broadcast
```

### 3. 启动后端 indexer

```bash
cd back_scripts
node indexer.js        # 或：npm start
```

- 轮询 anvil（默认 `http://127.0.0.1:8545`）的 `Transfer` 事件
- 提供 `GET http://127.0.0.1:9000/api/transfers/:address`
- 支持环境变量：`RPC_URL`、`TOKEN_ADDRESS`、`PORT`、`POLL_INTERVAL`、`START_BLOCK`
- 默认监听 `TOKEN_ADDRESS=0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`（新的 CalledToken 地址）

### 4. 启动前端

```bash
cd front
npm install
npm run dev            # http://localhost:5173
```

前端通过 wagmi 注入浏览器钱包（MetaMask 需切换到 anvil `31337` 网络并导入测试私钥）。支持：

- 连接/断开钱包
- **一步存款**：调用 `CalledToken.transferWithCallback(bank, amount)`，无需 approve
- **Permit2 签名存款**：
  1. 首次使用时点击「授权 Permit2」，调用 `CalledToken.approve(Permit2, MaxUint256)`（一次性无限额度授权）
  2. 输入金额后点击「签名并存入（Permit2）」，钱包弹出 EIP-712 签名（不消耗 gas）
  3. 前端把签名交给 `TokenBankV2.depositWithPermit2(permit, owner, signature)`，由合约调用 Permit2 完成转账并记账
- 取款：调用 `TokenBankV2.withdraw(amount)`
- 实时余额展示
- **转账记录**：每 5s 调用 `back_scripts/indexer.js` 拉取当前用户地址的相关转账记录并展示（含类型、数量、地址、交易哈希、区块）；资金流向银行为 `Deposit`，从银行流出为 `Withdraw`，其余为 `Send / Receive`

## 核心机制一：一步存款（tokenbank-v2）

传统 v1 需要两步：

```text
approve(bank, amount)  ->  deposit(amount)
```

tokenbank-v2 将其简化为一步——`CalledToken.transferWithCallback`：

```text
token.transferWithCallback(bank, amount)
  └─ 内部先执行 transfer(msg.sender, bank, amount)  // ERC20 转账
     └─ 若 bank 是合约，调用 bank.tokensReceived(msg.sender, amount)
        └─ TokenBankV2 在 tokensReceived 中自动记录存款
```

因此用户无需先 `approve`，一次调用即可完成存款。安全校验见合约内 `require`（仅允许代币合约调用回调等）。

## 核心机制二：Permit2 签名存款

### 合约接口

`TokenBank.sol` 新增（`TokenBankV2` 直接继承）：

```solidity
IPermit2 public immutable permit2;

event Permit2Deposit(address indexed user, uint256 amount);

function depositWithPermit2(
    IPermit2.PermitTransferFrom calldata permitTransfer,
    address owner,
    bytes calldata signature
) external nonReentrant
```

- `permitTransfer`：`{ permitted: { token, amount }, nonce, deadline }`
- `owner`：代币所有者（签名者），存款记入其账户（因此支持 relayer 代为提交签名）
- `signature`：用户对 Permit2 `PermitTransferFrom` 的 EIP-712 签名

### 完整流程

```text
1) token.approve(Permit2, MaxUint256)                    // 只需一次（一次性授权）
2) 用户离线签名 EIP-712 PermitTransferFrom：
   domain: { name: "Permit2", chainId: 31337, verifyingContract: Permit2 }
   types : PermitTransferFrom(TokenPermissions permitted, address spender,
                              uint256 nonce, uint256 deadline)
           TokenPermissions(address token, uint256 amount)
   message: {
     permitted: { token: CalledToken, amount },
     spender: TokenBankV2,                               // 必须是 TokenBank 地址
     nonce,                                              // 随机 uint256，防重放
     deadline                                            // 过期时间（前端默认 1 小时）
   }
3) 调用 TokenBank.depositWithPermit2(permit, owner, signature)
   └─ Permit2.permitTransferFrom(...)
      ├─ 校验 deadline、使用无序 nonce 位图防重放
      ├─ 校验签名（spender 绑定为 msg.sender = TokenBank）
      └─ CalledToken.transferFrom(owner, TokenBank, amount)
   └─ balances[owner] += amount
   └─ emit Permit2Deposit(owner, amount)
```

要点：

- **注意区分授权对象**：用户是向 **Permit2 合约**做 ERC20 `approve`，而不是向 TokenBank 授权；之后每次存款只需签名，不再需要发 `approve` 交易。
- **Permit2 的 EIP-712 domain 没有 `version` 字段**（只有 `name`、`chainId`、`verifyingContract`），前端与合约测试均已按此实现。
- **本地部署 Permit2**：Uniswap 只在主网/部分测试网部署了官方 Permit2，本地 anvil 上需要先部署。本仓库把官方源码放在 `contract/lib/permit2`、所需 solmate 放在 `contract/lib/solmate`，由 `Deploy.s.sol` / `DeployPermit2.s.sol` 部署。为统一用 solc 0.8.24 编译，vendored Permit2 源码的 `pragma solidity 0.8.17` 已放宽为 `^0.8.17`，其余逻辑未改动。
- **安全校验**：`nonReentrant` 重入保护；检查 `amount != 0`、`owner != 0`、`permitted.token == token`；先更新 `balances` 再调用 Permit2（失败会整笔回滚）；签名、deadline、nonce 由 Permit2 合约校验。

## 网页转账成功展示

<img width="930" height="764" alt="withdraw" src="https://github.com/user-attachments/assets/6d121913-06f0-4024-9652-04d4a325bfbc" />

## 加入Permit2前端页面展示
<img width="928" height="1227" alt="image" src="https://github.com/user-attachments/assets/fd433eec-ed5e-4912-badb-e1280d5d67b6" />


## 合约测试

```bash
cd contract
forge test -vv
```

共 12 项测试，全部通过，覆盖：

- `transferWithCallback` 一步存款、取款、普通 `approve + deposit`、回调权限校验
- Permit2 签名存款（含 relayer 代提交）、Permit2 存款后取款
- 同一签名重放失败（`InvalidNonce`）、签名过期失败（`SignatureExpired`）
- 未授权 Permit2 失败、permit 中 token 错误失败、金额为 0 失败、签名 spender 错误失败

## 技术栈

- 合约：Solidity 0.8.24，Foundry，Uniswap Permit2 + solmate（vendored）
- 前端：**Vite + React 19 + wagmi v3 + viem v2 + @tanstack/react-query**
- 后端：Node 20 原生 `http` + `fetch`，零第三方依赖
- 本地链：Anvil（Foundry）

## 已确认的合约地址（本地 anvil 部署一次）

> 每次重启 anvil 后地址不变（CREATE 确定性地址），除非重建链。以下为按 `Deploy.s.sol` 顺序（Permit2 → CalledToken → TokenBankV2）部署得到的地址：

| 合约 | 地址 | Deployer nonce |
| --- | --- | --- |
| Permit2 | `0x5FbDB2315678afecb367f032d93F642f64180aa3` | 0 |
| CalledToken | `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512` | 1 |
| TokenBankV2 | `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0` | 2 |
| Deployer | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | - |

## English Overview

A full-stack TokenBank demo built with Foundry, Vite + React + wagmi/viem, and a zero-dependency Node indexer.

- **One-step deposit**: `CalledToken.transferWithCallback(bank, amount)` triggers `TokenBankV2.tokensReceived` and credits the deposit without a prior `approve`.
- **Permit2 signature deposit**: `TokenBank.depositWithPermit2(permitTransfer, owner, signature)` verifies an EIP-712 `PermitTransferFrom` signature through Uniswap Permit2 and transfers tokens in a single transaction. Users approve **Permit2** once (`approve(Permit2, MaxUint256)`), then only sign off-chain messages for each deposit.
- **Local Permit2 deployment**: the official Uniswap Permit2 sources are vendored under `contract/lib/permit2` and deployed first by `script/Deploy.s.sol` (or separately by `script/DeployPermit2.s.sol`, reusing it via `PERMIT2_ADDRESS`).

Quick start:

```bash
# 1. local chain
anvil
# 2. deploy Permit2 → CalledToken → TokenBankV2
cd contract && forge script script/Deploy.s.sol:Deploy --rpc-url http://127.0.0.1:8545 --broadcast
# 3. tests (12 passing)
forge test
# 4. indexer and frontend
cd ../back_scripts && node indexer.js
cd ../front && npm install && npm run dev
```

Local anvil addresses: Permit2 `0x5FbDB2315678afecb367f032d93F642f64180aa3`, CalledToken `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`, TokenBankV2 `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`.

Permit2 EIP-712 domain: `{ name: "Permit2", chainId: 31337, verifyingContract: <Permit2> }` (no `version` field). Types: `PermitTransferFrom(TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline)` and `TokenPermissions(address token, uint256 amount)`, with `spender = TokenBankV2`.

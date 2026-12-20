import { useEffect, useState } from "react";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useReadContract,
  useSignTypedData,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { formatEther, maxUint256, parseEther } from "viem";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Copy,
  Droplets,
  History,
  KeyRound,
  Landmark,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import {
  ANVIL_CHAIN_ID,
  BANK_ADDRESS,
  INDEXER_API,
  PERMIT2_ADDRESS,
  TOKEN_ADDRESS,
} from "./constants/addresses";
import { erc20Abi, tokenBankAbi } from "./constants/abis";
import "./App.css";

// ---------- Indexer 返回的转账记录类型 ----------
type TransferRecord = {
  blockNumber: string;
  txHash: string;
  from: string;
  to: string;
  value: string;
  timestamp: string;
  type?: string;
};

const shorten = (addr: string, n = 6) =>
  addr.length <= 20 ? addr : `${addr.slice(0, n)}...${addr.slice(-4)}`;

// ---------- Permit2 EIP-712 签名类型 ----------
// 注意：Permit2 的 EIP-712 domain 只有 name / chainId / verifyingContract，没有 version 字段
const PERMIT2_DOMAIN_NAME = "Permit2" as const;

const PERMIT2_TYPES = {
  PermitTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
} as const;

/** 生成随机 uint256 nonce，避免同一签名被重放（Permit2 使用无序 nonce 位图） */
const randomPermit2Nonce = (): bigint => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
};

/** 安全解析输入金额，非法输入返回 0n */
const parseAmountSafe = (value: string): bigint => {
  if (!value || Number(value) <= 0) return 0n;
  try {
    return parseEther(value);
  } catch {
    return 0n;
  }
};

// ---------- 转账记录表格 ----------
function TransferHistory({ address }: { address: string }) {
  const [records, setRecords] = useState<TransferRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const fetchRecords = async () => {
    if (!address) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${INDEXER_API}/api/transfers/${address}`);
      const json = await res.json();
      if (json.code === 0) {
        const bank = BANK_ADDRESS.toLowerCase();
        const self = address.toLowerCase();
        const rows = (json.data || []).map((r: TransferRecord) => {
          const from = r.from.toLowerCase();
          const to = r.to.toLowerCase();
          // 依据资金流向判断类型：流向银行为存款，从银行流出为取款
          let type = "Transfer";
          if (to === bank) type = "Deposit";
          else if (from === bank) type = "Withdraw";
          else if (from === self) type = "Send";
          else type = "Receive";
          return { ...r, type };
        });
        setRecords(rows);
      } else {
        setError(json.msg || "查询失败");
      }
    } catch (e) {
      setError(
        `无法连接 indexer 服务（${INDEXER_API}），请确认 back_scripts/indexer.js 已启动。可通过 npm run indexer 启动。`
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecords();
    const timer = setInterval(fetchRecords, 5000);
    return () => clearInterval(timer);
  }, [address]);

  const copyHash = (hash: string) => {
    navigator.clipboard?.writeText(hash).then(() => {
      setCopied(hash);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  return (
    <div className="card">
      <div className="card-head">
        <div className="card-title">
          <span className="icon icon-blue">
            <History size={18} />
          </span>
          <h2>转账记录</h2>
          <p>由 back_scripts/indexer.js 从链上 Transfer 事件索引</p>
        </div>
        <button className="ghost" onClick={fetchRecords} disabled={loading}>
          <RefreshCw size={14} className={loading ? "spin" : ""} />
          {loading ? "刷新中" : "刷新"}
        </button>
      </div>

      {error && (
        <div className="notice error">
          <X size={14} />
          <span>{error}</span>
        </div>
      )}

      {!error && records.length === 0 && !loading && (
        <div className="empty">暂无转账记录，先在上方发起一笔存款吧</div>
      )}

      {records.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>类型</th>
                <th>数量</th>
                <th>从</th>
                <th>到</th>
                <th>TX HASH</th>
                <th>区块</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r, i) => {
                const isDeposit = r.type === "Deposit";
                const isWithdraw = r.type === "Withdraw";
                return (
                  <tr key={r.txHash + i}>
                    <td>
                      <span
                        className={`badge ${
                          isDeposit
                            ? "badge-blue"
                            : isWithdraw
                              ? "badge-green"
                              : "badge-gray"
                        }`}
                      >
                        {isDeposit ? (
                          <ArrowDownToLine size={12} />
                        ) : (
                          <ArrowUpFromLine size={12} />
                        )}
                        {r.type}
                      </span>
                    </td>
                    <td className="mono">{formatEther(BigInt(r.value))} CTK</td>
                    <td className="mono dim">{shorten(r.from)}</td>
                    <td className="mono dim">{shorten(r.to)}</td>
                    <td>
                      <button className="hash" onClick={() => copyHash(r.txHash)}>
                        {copied === r.txHash ? "已复制" : shorten(r.txHash, 10)}
                        <Copy size={12} />
                      </button>
                    </td>
                    <td className="mono dim">#{r.blockNumber}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- 连接钱包按钮 ----------
function ConnectButton() {
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const [error, setError] = useState<string | null>(null);

  if (isConnected && address) {
    return (
      <div className="wallet-box">
        <span className="dot dot-green" />
        <code>{shorten(address)}</code>
        <button className="ghost" onClick={() => disconnect()}>
          断开
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
      <button
        className="primary"
        onClick={() => {
          setError(null);
          const connector = connectors[0];
          if (!connector) {
            setError("未检测到浏览器钱包，请安装 MetaMask");
            return;
          }
          connect({ connector });
        }}
      >
        <Wallet size={16} />
        连接钱包
      </button>
      {error && <span className="err-text">{error}</span>}
    </div>
  );
}

// ---------- 主页面 ----------
export default function App() {
  const { address, isConnected, chainId } = useAccount();

  // 读:代币余额
  const { data: tokenBalance, refetch: refetchToken } = useReadContract({
    address: TOKEN_ADDRESS,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address },
  });

  // 读:银行存款
  const { data: bankBalance, refetch: refetchBank } = useReadContract({
    address: BANK_ADDRESS,
    abi: tokenBankAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address },
  });

  // 读:用户给 Permit2 的 ERC20 授权额度
  const { data: permit2Allowance, refetch: refetchPermit2Allowance } = useReadContract({
    address: TOKEN_ADDRESS,
    abi: erc20Abi,
    functionName: "allowance",
    args: address ? [address, PERMIT2_ADDRESS] : undefined,
    query: { enabled: !!address },
  });

  // 写:一步存款 (transferWithCallback)
  const deposit = useWriteContract();
  const depositReceipt = useWaitForTransactionReceipt({ hash: deposit.data });

  // 写:取款
  const withdraw = useWriteContract();
  const withdrawReceipt = useWaitForTransactionReceipt({ hash: withdraw.data });

  // 写:授权 Permit2（ERC20 approve）
  const approvePermit2 = useWriteContract();
  const approvePermit2Receipt = useWaitForTransactionReceipt({
    hash: approvePermit2.data,
  });

  // 写:Permit2 签名存款
  const permit2Deposit = useWriteContract();
  const permit2DepositReceipt = useWaitForTransactionReceipt({
    hash: permit2Deposit.data,
  });

  // 签:Permit2 EIP-712 离线签名
  const {
    mutateAsync: signTypedDataAsync,
    isPending: isSigningPermit2,
    error: signPermit2Error,
    reset: resetSignPermit2,
  } = useSignTypedData();

  const [depositAmount, setDepositAmount] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [permit2Amount, setPermit2Amount] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  // 交易确认后刷新余额
  useEffect(() => {
    if (depositReceipt.isSuccess) {
      refetchToken();
      refetchBank();
      setNotice("存款成功 🎉");
    }
  }, [depositReceipt.isSuccess, refetchToken, refetchBank]);

  useEffect(() => {
    if (withdrawReceipt.isSuccess) {
      refetchToken();
      refetchBank();
      setNotice("取款成功 ✅");
    }
  }, [withdrawReceipt.isSuccess, refetchToken, refetchBank]);

  useEffect(() => {
    if (approvePermit2Receipt.isSuccess) {
      refetchPermit2Allowance();
      setNotice("Permit2 授权成功，现在可以签名存款了 ✅");
    }
  }, [approvePermit2Receipt.isSuccess, refetchPermit2Allowance]);

  useEffect(() => {
    if (permit2DepositReceipt.isSuccess) {
      refetchToken();
      refetchBank();
      refetchPermit2Allowance();
      setPermit2Amount("");
      setNotice("Permit2 签名存款成功 🎉");
    }
  }, [
    permit2DepositReceipt.isSuccess,
    refetchToken,
    refetchBank,
    refetchPermit2Allowance,
  ]);

  // 关键修复：仅当本次会话发起了交易，才判定为 pending，避免刷新后永久转圈
  const depositPending = deposit.isPending || (!!deposit.data && depositReceipt.isPending);
  const withdrawPending = withdraw.isPending || (!!withdraw.data && withdrawReceipt.isPending);
  const approvePermit2Pending =
    approvePermit2.isPending || (!!approvePermit2.data && approvePermit2Receipt.isPending);
  const permit2DepositPending =
    isSigningPermit2 ||
    permit2Deposit.isPending ||
    (!!permit2Deposit.data && permit2DepositReceipt.isPending);

  const permit2AmountWei = parseAmountSafe(permit2Amount);
  const permit2AllowanceValue =
    permit2Allowance !== undefined ? BigInt(permit2Allowance) : 0n;
  // 没授权，或授权额度不足以覆盖本次存款金额时，需要重新授权
  const needsPermit2Approval =
    permit2AllowanceValue === 0n ||
    (permit2AmountWei > 0n && permit2AllowanceValue < permit2AmountWei);
  const permit2AllowanceLabel =
    permit2AllowanceValue === 0n
      ? "尚未授权"
      : permit2AllowanceValue === maxUint256
        ? "已授权无限额度"
        : `已授权 ${formatEther(permit2AllowanceValue)} CTK`;

  const handleDeposit = () => {
    if (!address || !depositAmount || Number(depositAmount) <= 0) return;
    setNotice(null);
    deposit.writeContract({
      address: TOKEN_ADDRESS,
      abi: erc20Abi,
      functionName: "transferWithCallback",
      args: [BANK_ADDRESS, parseEther(depositAmount)],
    });
  };

  const handleWithdraw = () => {
    if (!address || !withdrawAmount || Number(withdrawAmount) <= 0) return;
    setNotice(null);
    withdraw.writeContract({
      address: BANK_ADDRESS,
      abi: tokenBankAbi,
      functionName: "withdraw",
      args: [parseEther(withdrawAmount)],
    });
  };

  // 第 1 步：ERC20 approve 给 Permit2（一次性无限额度）
  const handleApprovePermit2 = () => {
    if (!address) return;
    setNotice(null);
    resetSignPermit2();
    approvePermit2.writeContract({
      address: TOKEN_ADDRESS,
      abi: erc20Abi,
      functionName: "approve",
      args: [PERMIT2_ADDRESS, maxUint256],
    });
  };

  // 第 2 步：离线签名 PermitTransferFrom → 调用 TokenBank.depositWithPermit2
  const handlePermit2Deposit = async () => {
    if (!address || permit2AmountWei === 0n || needsPermit2Approval) return;
    setNotice(null);
    resetSignPermit2();
    try {
      const nonce = randomPermit2Nonce();
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 60 * 60); // 1 小时有效

      const signature = await signTypedDataAsync({
        domain: {
          name: PERMIT2_DOMAIN_NAME,
          chainId: chainId ?? ANVIL_CHAIN_ID,
          verifyingContract: PERMIT2_ADDRESS,
        },
        types: PERMIT2_TYPES,
        primaryType: "PermitTransferFrom",
        message: {
          permitted: {
            token: TOKEN_ADDRESS,
            amount: permit2AmountWei,
          },
          spender: BANK_ADDRESS,
          nonce,
          deadline,
        },
      });

      permit2Deposit.writeContract({
        address: BANK_ADDRESS,
        abi: tokenBankAbi,
        functionName: "depositWithPermit2",
        args: [
          {
            permitted: {
              token: TOKEN_ADDRESS,
              amount: permit2AmountWei,
            },
            nonce,
            deadline,
          },
          address,
          signature,
        ],
      });
    } catch {
      // 签名被拒绝/失败时，错误已由 signPermit2Error 暴露在界面上
    }
  };

  return (
    <main className="page">
      <div className="bg-glow" aria-hidden />
      <div className="bg-glow-right" aria-hidden />

      <nav className="nav">
        <a href="#top" className="brand">
          <span className="brand-mark">
            <Droplets size={20} />
          </span>
          <span>
            Token<span className="accent">Bank</span>
          </span>
        </a>
        <ConnectButton />
      </nav>

      <section id="top" className="container">
        <header className="hero">
          <div>
            <p className="eyebrow">
              <ShieldCheck size={14} />
              CalledToken · tokenbank-v2 · Permit2
            </p>
            <h1>一步存款，即存即得</h1>
            <p className="hero-sub">
              支持 transferWithCallback 回调一步存款，也支持 Uniswap Permit2
              离线签名授权存款（一次 approve，之后只需签名）。
            </p>
          </div>
          <div className="chain-pill">
            <span className="dot dot-green" />
            Anvil Local (31337)
          </div>
        </header>

        {notice && (
          <div className="notice success">
            <span>{notice}</span>
            <button className="close" onClick={() => setNotice(null)}>
              <X size={14} />
            </button>
          </div>
        )}

        <section className="cards">
          <article className="card">
            <div className="card-title">
              <span className="icon icon-violet">
                <ArrowDownToLine size={20} />
              </span>
              <h2>存入代币</h2>
              <p>transferWithCallback 一步入金</p>
            </div>
            {!isConnected ? (
              <div className="empty">请先连接钱包</div>
            ) : (
              <div className="form">
                <label>存款数量</label>
                <div className="input-row">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0.0"
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                  />
                  <button
                    className="max-btn"
                    onClick={() =>
                      setDepositAmount(
                        tokenBalance ? formatEther(BigInt(tokenBalance)) : ""
                      )
                    }
                  >
                    MAX
                  </button>
                </div>
                <button
                  className="primary block"
                  onClick={handleDeposit}
                  disabled={depositPending || !depositAmount}
                >
                  {depositPending ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      存款中…
                    </>
                  ) : (
                    "存入 CalledToken 到银行"
                  )}
                </button>
                {deposit.error && (
                  <p className="err-text">{(deposit.error as Error).message}</p>
                )}
              </div>
            )}
          </article>

          <article className="card">
            <div className="card-title">
              <span className="icon icon-green">
                <ArrowUpFromLine size={20} />
              </span>
              <h2>提取代币</h2>
              <p>从银行取回你的资产</p>
            </div>
            {!isConnected ? (
              <div className="empty">请先连接钱包</div>
            ) : (
              <div className="form">
                <label>取款数量</label>
                <div className="input-row">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0.0"
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                  />
                  <button
                    className="max-btn"
                    onClick={() =>
                      setWithdrawAmount(
                        bankBalance ? formatEther(BigInt(bankBalance)) : ""
                      )
                    }
                  >
                    MAX
                  </button>
                </div>
                <button
                  className="primary block green"
                  onClick={handleWithdraw}
                  disabled={withdrawPending || !withdrawAmount}
                >
                  {withdrawPending ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      取款中…
                    </>
                  ) : (
                    "提取代币"
                  )}
                </button>
                {withdraw.error && (
                  <p className="err-text">{(withdraw.error as Error).message}</p>
                )}
              </div>
            )}
          </article>

          {/* ---------- Permit2 签名存款 ---------- */}
          <article className="card permit2-card">
            <div className="permit2-head">
              <div className="card-title">
                <span className="icon icon-violet">
                  <KeyRound size={20} />
                </span>
                <h2>Permit2 签名存款</h2>
                <p>
                  一次 approve 给 Permit2，之后每次只需离线签名，由 TokenBank 调用
                  Permit2 完成转账入金
                </p>
              </div>
              <span className="permit2-tag">Permit2</span>
            </div>

            {!isConnected ? (
              <div className="empty">请先连接钱包</div>
            ) : (
              <div className="permit2-body">
                <div className="permit2-steps">
                  <div className={`step ${!needsPermit2Approval ? "step-done" : ""}`}>
                    <span className="step-index">
                      {!needsPermit2Approval ? <CheckCircle2 size={16} /> : "1"}
                    </span>
                    <div>
                      <strong>授权 Permit2 合约</strong>
                      <p>
                        {permit2AllowanceLabel} · Permit2：
                        <code>{shorten(PERMIT2_ADDRESS)}</code>
                      </p>
                    </div>
                    {needsPermit2Approval && (
                      <button
                        className="ghost permit2-approve"
                        onClick={handleApprovePermit2}
                        disabled={approvePermit2Pending}
                      >
                        {approvePermit2Pending ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <KeyRound size={14} />
                        )}
                        {approvePermit2Pending ? "授权中…" : "授权 Permit2"}
                      </button>
                    )}
                  </div>

                  <div className={`step ${needsPermit2Approval ? "step-disabled" : ""}`}>
                    <span className="step-index">2</span>
                    <div>
                      <strong>离线签名并存款</strong>
                      <p>
                        对 PermitTransferFrom 做 EIP-712 签名（spender = TokenBank），无需再发
                        approve 交易
                      </p>
                    </div>
                  </div>
                </div>

                <div className="form permit2-form">
                  <label>存款数量</label>
                  <div className="input-row">
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="0.0"
                      value={permit2Amount}
                      onChange={(e) => setPermit2Amount(e.target.value)}
                    />
                    <button
                      className="max-btn"
                      onClick={() =>
                        setPermit2Amount(
                          tokenBalance ? formatEther(BigInt(tokenBalance)) : ""
                        )
                      }
                    >
                      MAX
                    </button>
                  </div>
                  <button
                    className="primary block permit2-submit"
                    onClick={handlePermit2Deposit}
                    disabled={
                      permit2DepositPending ||
                      permit2AmountWei === 0n ||
                      needsPermit2Approval
                    }
                  >
                    {permit2DepositPending ? (
                      <>
                        <Loader2 size={16} className="spin" />
                        {isSigningPermit2 ? "等待钱包签名…" : "存款中…"}
                      </>
                    ) : (
                      <>
                        <KeyRound size={16} />
                        签名并存入（Permit2）
                      </>
                    )}
                  </button>
                  {needsPermit2Approval && (
                    <p className="hint-text">
                      请先完成第 1 步：授权 Permit2 合约使用你的 CTK（一次性无限额度授权）。
                    </p>
                  )}
                  {(signPermit2Error || permit2Deposit.error) && (
                    <p className="err-text">
                      {((signPermit2Error || permit2Deposit.error) as Error).message}
                    </p>
                  )}
                  {approvePermit2.error && (
                    <p className="err-text">{(approvePermit2.error as Error).message}</p>
                  )}
                </div>
              </div>
            )}
          </article>

          <article className="card stats">
            <div className="card-title">
              <span className="icon icon-amber">
                <Landmark size={20} />
              </span>
              <h2>我的资产</h2>
              <p>实时余额</p>
            </div>
            {!isConnected ? (
              <div className="empty">连接钱包后查看</div>
            ) : (
              <div className="stats-grid">
                <div className="stat">
                  <span className="stat-label">钱包余额</span>
                  <span className="stat-value">
                    {tokenBalance ? formatEther(BigInt(tokenBalance)) : "0.0"}{" "}
                    <small>CTK</small>
                  </span>
                </div>
                <div className="stat">
                  <span className="stat-label">银行存款</span>
                  <span className="stat-value">
                    {bankBalance ? formatEther(BigInt(bankBalance)) : "0.0"}{" "}
                    <small>CTK</small>
                  </span>
                </div>
                <div className="stat address-box">
                  <span className="stat-label">当前地址</span>
                  <code>{address}</code>
                </div>
              </div>
            )}
          </article>
        </section>

        <TransferHistory address={address || ""} />

        <footer className="footer">
          <span>TokenBank · CalledToken one-step &amp; Permit2 deposit demo</span>
          <a href="#top" className="ghost-link">
            回到顶部
          </a>
        </footer>
      </section>
    </main>
  );
}
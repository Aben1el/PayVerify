import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  LayoutGrid,
  Store,
  Smartphone,
  CreditCard,
  MessageSquare,
  FlaskConical,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  LogOut,
  Plus,
  FolderKanban,
} from 'lucide-react';
import ProjectsSection, { type ProjectItem } from './ProjectsSection';

type AdminTab = 'overview' | 'projects' | 'merchants' | 'phones' | 'payments' | 'sms' | 'test';

interface Merchant {
  id: string;
  name: string;
  username: string | null;
  api_key: string;
  webhook_url: string | null;
  webhook_secret: string;
  telebirr_name: string | null;
  telebirr_phone: string | null;
  cbe_name: string | null;
  cbe_account: string | null;
  pay_instructions: string | null;
  created_at: number;
}

interface Device {
  id: string;
  merchant_id: string;
  merchant_name: string;
  name: string;
  device_key: string;
  last_seen_at: number | null;
  revoked_at: number | null;
  created_at: number;
}

interface Payment {
  id: string;
  merchant_name: string;
  reference: string | null;
  amount: number;
  currency: string;
  status: string;
  txn_id: string | null;
  attempts: number;
  created_at: number;
}

interface SmsRow {
  id: number;
  device_name: string;
  sender: string | null;
  body: string;
  provider: string | null;
  txn_id: string | null;
  amount: number | null;
  parsed: number;
  claimed_payment_id: string | null;
  received_at: number;
}

interface Overview {
  merchants: Merchant[];
  devices: Device[];
  projects?: ProjectItem[];
  storageMode: string;
  stats: {
    payments_total: number;
    payments_confirmed: number;
    sms_total: number;
    sms_unparsed: number;
    pending_projects?: number;
  };
}

function fmt(t: number | null | undefined): string {
  return t ? new Date(t).toLocaleString() : '—';
}

function CopyBtn({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // ignore
        }
      }}
      aria-label={`Copy ${label}`}
      className="glass-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
    >
      {copied ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3 opacity-70" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

const NAV: { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'merchants', label: 'Merchants', icon: Store },
  { id: 'phones', label: 'Phones', icon: Smartphone },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'sms', label: 'SMS log', icon: MessageSquare },
  { id: 'test', label: 'Test', icon: FlaskConical },
];

export default function AdminConsole({
  token,
  username,
  onLogout,
  onExpired,
  onGoHome,
}: {
  token: string;
  username: string;
  onLogout: () => void;
  onExpired: () => void;
  onGoHome?: () => void;
}) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<Overview | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [smsRows, setSmsRows] = useState<SmsRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [globalErr, setGlobalErr] = useState('');

  // Master Admin credential update
  const [maUser, setMaUser] = useState(username);
  const [maPass, setMaPass] = useState('');
  const [maMsg, setMaMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Quick create user account (Overview)
  const [qaName, setQaName] = useState('');
  const [qaUser, setQaUser] = useState('');
  const [qaPass, setQaPass] = useState('');
  const [qaTPhone, setQaTPhone] = useState('');
  const [qaTName, setQaTName] = useState('');
  const [qaBusy, setQaBusy] = useState(false);
  const [qaErr, setQaErr] = useState('');
  const [qaCreated, setQaCreated] = useState<{ name: string; username: string; password: string } | null>(null);

  // New merchant form
  const [mn, setMn] = useState('');
  const [mw, setMw] = useState('');
  const [mu, setMu] = useState('');
  const [mp, setMp] = useState('');
  const [mtn, setMtn] = useState('');
  const [mtp, setMtp] = useState('');
  const [mcn, setMcn] = useState('');
  const [mca, setMca] = useState('');
  const [mi, setMi] = useState('');
  const [mMsg, setMMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Edit / Connect merchant
  const [editId, setEditId] = useState<string | null>(null);
  const [connectId, setConnectId] = useState<string | null>(null);
  const [emName, setEmName] = useState('');
  const [emHook, setEmHook] = useState('');
  const [emUser, setEmUser] = useState('');
  const [emPass, setEmPass] = useState('');
  const [emTName, setEmTName] = useState('');
  const [emTPhone, setEmTPhone] = useState('');
  const [emCName, setEmCName] = useState('');
  const [emCAcc, setEmCAcc] = useState('');
  const [emInst, setEmInst] = useState('');
  const [emMsg, setEmMsg] = useState('');
  const [connMsg, setConnMsg] = useState('');
  const [confirmRotateId, setConfirmRotateId] = useState<string | null>(null);

  // Add phone
  const [dm, setDm] = useState('');
  const [dn, setDn] = useState('Shop phone');
  const [dMsg, setDMsg] = useState('');

  // Filters
  const [payFilter, setPayFilter] = useState<'all' | 'pending' | 'confirmed' | 'expired'>('all');
  const [payQ, setPayQ] = useState('');
  const [smsFilter, setSmsFilter] = useState<'all' | 'parsed' | 'unparsed' | 'used'>('all');
  const [smsQ, setSmsQ] = useState('');

  // Test tool
  const [tm, setTm] = useState('');
  const [ta, setTa] = useState('100');
  const [tPayOut, setTPayOut] = useState<{ text: string; url?: string } | null>(null);
  const [sd, setSd] = useState('');
  const [ss, setSs] = useState('127');
  const [sb, setSb] = useState(
    'Dear Abebe You have received ETB 100.00 from Kebede(2519****12) on 01/01/2026 10:00:00. Your transaction number is CAB1C2D3E4. Thank you.',
  );
  const [tSmsOut, setTSmsOut] = useState('');

  const admApi = useCallback(
    async (path: string, body?: unknown, method?: string) => {
      const res = await fetch('/admin/' + path, {
        method: method || (body !== undefined ? 'POST' : 'GET'),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        onExpired();
        throw new Error('session expired');
      }
      if (!res.ok) throw new Error(json.error || 'Request failed');
      return json;
    },
    [token, onExpired],
  );

  const loadAll = useCallback(async () => {
    setBusy(true);
    setGlobalErr('');
    try {
      const ov: Overview = await admApi('overview');
      setData(ov);
      if (ov.merchants.length > 0) {
        setDm((prev) => prev || ov.merchants[0].id);
        setTm((prev) => prev || ov.merchants[0].id);
      }
      const activeDev = ov.devices.find((d) => !d.revoked_at);
      if (activeDev) setSd((prev) => prev || activeDev.id);
    } catch (e) {
      if ((e as Error).message !== 'session expired') {
        setGlobalErr((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  }, [admApi]);

  const loadPayments = useCallback(async () => {
    try {
      setPayments(await admApi('payments'));
    } catch {
      // handled
    }
  }, [admApi]);

  const loadSms = useCallback(async () => {
    try {
      setSmsRows(await admApi('sms'));
    } catch {
      // handled
    }
  }, [admApi]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === 'payments') loadPayments();
    if (tab === 'sms') loadSms();
  }, [tab, loadPayments, loadSms]);

  const startEdit = (m: Merchant) => {
    setEditId(m.id);
    setEmName(m.name);
    setEmHook(m.webhook_url || '');
    setEmUser(m.username || '');
    setEmPass('');
    setEmTName(m.telebirr_name || '');
    setEmTPhone(m.telebirr_phone || '');
    setEmCName(m.cbe_name || '');
    setEmCAcc(m.cbe_account || '');
    setEmInst(m.pay_instructions || '');
    setEmMsg('');
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setMaMsg(null);
    try {
      const r = await admApi('credentials', { username: maUser.trim(), password: maPass });
      setMaPass('');
      setMaUser(r.username);
      setMaMsg({ ok: true, text: `Saved. Admin username is now "${r.username}".` });
    } catch (err) {
      setMaMsg({ ok: false, text: (err as Error).message });
    }
  };

  const handleQuickCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setQaErr('');
    setQaCreated(null);
    const cleanName = qaName.trim();
    const cleanUser = qaUser.trim();
    if (!cleanName || !cleanUser || qaPass.length < 6) {
      setQaErr('Enter a display name, username, and password (at least 6 characters).');
      return;
    }
    setQaBusy(true);
    try {
      const created: Merchant = await admApi('merchants', {
        name: cleanName,
        username: cleanUser,
        password: qaPass,
        telebirr_phone: qaTPhone.trim() || undefined,
        telebirr_name: qaTName.trim() || undefined,
      });
      setQaCreated({
        name: created.name,
        username: created.username || cleanUser.toLowerCase(),
        password: qaPass,
      });
      setQaName('');
      setQaUser('');
      setQaPass('');
      setQaTPhone('');
      setQaTName('');
      await loadAll();
    } catch (err) {
      setQaErr((err as Error).message);
    } finally {
      setQaBusy(false);
    }
  };

  const handleCreateMerchant = async (e: React.FormEvent) => {
    e.preventDefault();
    setMMsg(null);
    try {
      const created: Merchant = await admApi('merchants', {
        name: mn,
        username: mu || undefined,
        password: mp || undefined,
        webhook_url: mw || undefined,
        telebirr_name: mtn || undefined,
        telebirr_phone: mtp || undefined,
        cbe_name: mcn || undefined,
        cbe_account: mca || undefined,
        pay_instructions: mi || undefined,
      });
      setMn('');
      setMw('');
      setMu('');
      setMp('');
      setMtn('');
      setMtp('');
      setMcn('');
      setMca('');
      setMi('');
      setConnectId(created.id);
      setMMsg({ ok: true, text: `Created ${created.name}${created.username ? ` (@${created.username})` : ''}.` });
      await loadAll();
    } catch (err) {
      setMMsg({ ok: false, text: (err as Error).message });
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editId) return;
    setEmMsg('');
    try {
      const body: Record<string, string> = {
        name: emName,
        username: emUser,
        webhook_url: emHook,
        telebirr_name: emTName,
        telebirr_phone: emTPhone,
        cbe_name: emCName,
        cbe_account: emCAcc,
        pay_instructions: emInst,
      };
      if (emPass) body.password = emPass;
      await admApi(`merchants/${encodeURIComponent(editId)}`, body, 'PATCH');
      setEditId(null);
      await loadAll();
    } catch (err) {
      setEmMsg((err as Error).message);
    }
  };

  const handleAddPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setDMsg('');
    try {
      await admApi('devices', { merchant_id: dm, name: dn });
      setDn('Shop phone');
      setDMsg('Device key created.');
      await loadAll();
    } catch (err) {
      setDMsg((err as Error).message);
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await admApi(`devices/${encodeURIComponent(id)}/revoke`, {});
      await loadAll();
    } catch (err) {
      setDMsg((err as Error).message);
    }
  };

  const origin = window.location.origin;
  const merchants = data?.merchants || [];
  const devices = data?.devices || [];
  const projects = data?.projects || [];
  const activeDevices = devices.filter((d) => !d.revoked_at);
  const stats = data?.stats || { payments_total: 0, payments_confirmed: 0, sms_total: 0, sms_unparsed: 0, pending_projects: 0 };
  const connecting = merchants.find((m) => m.id === connectId) || null;
  const connDevice = connecting ? devices.find((d) => d.merchant_id === connecting.id && !d.revoked_at) : null;

  const filteredPayments = payments.filter((p) => {
    if (payFilter !== 'all' && p.status !== payFilter) return false;
    const q = payQ.trim().toLowerCase();
    if (!q) return true;
    return [p.id, p.merchant_name, p.reference, p.txn_id, p.status].some((v) =>
      String(v || '').toLowerCase().includes(q),
    );
  });

  const filteredSms = smsRows.filter((s) => {
    if (smsFilter === 'parsed' && !s.parsed) return false;
    if (smsFilter === 'unparsed' && s.parsed) return false;
    if (smsFilter === 'used' && !s.claimed_payment_id) return false;
    const q = smsQ.trim().toLowerCase();
    if (!q) return true;
    return [s.sender, s.body, s.txn_id, s.device_name, s.provider].some((v) =>
      String(v || '').toLowerCase().includes(q),
    );
  });

  return (
    <div className="ambient-canvas min-h-screen text-slate-900 pb-16">
      <div className="sticky top-3.5 z-40 px-4 pt-3.5 flex justify-center">
        <header className="glass-nav w-full max-w-[1040px] min-h-[52px] px-3 py-1.5 rounded-2xl flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => (onGoHome ? onGoHome() : setTab('overview'))}
              title="Back to home"
              className="inline-flex items-center gap-2 font-bold text-[14.5px] tracking-tight text-slate-900 whitespace-nowrap shrink-0 px-1.5 py-1 hover:opacity-80 transition cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>PayVerify</span>
            </button>
            <span className="hidden md:block w-px h-[18px] bg-slate-900/15" aria-hidden="true" />
          </div>

          <nav className="flex items-center justify-center gap-1 flex-wrap order-3 md:order-2 w-full md:w-auto" aria-label="Admin sections">
            {NAV.map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1.5 rounded-[10px] text-[13px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                    active
                      ? 'bg-slate-900/8 text-slate-900 border border-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]'
                      : 'text-slate-600 border border-transparent hover:text-slate-900 hover:bg-white/45'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0 order-2 md:order-3">
            <span className="hidden sm:inline text-[12px] font-mono font-medium text-slate-600 whitespace-nowrap">
              {maUser || username}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-[10px] bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Log out</span>
            </button>
          </div>
        </header>
      </div>

      <main className="max-w-[1040px] mx-auto px-4 pt-6 space-y-4">
        {globalErr && (
          <div className="glass-surface rounded-xl px-4 py-3 text-[13px] text-red-700 font-medium">{globalErr}</div>
        )}

        {tab === 'overview' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[24px] sm:text-[26px] font-bold tracking-tight leading-tight">Master Admin Overview</h1>
                <p className="text-[13.5px] text-slate-600 mt-0.5">
                  Manage merchants, logins, phones, and payment verification ({data?.storageMode === 'postgres' ? 'PostgreSQL' : 'Local SQLite'})
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadAll}
                  className="glass-btn inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('merchants')}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Manage Accounts</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Total Payments</div>
                <div className="text-[28px] font-bold tabular-nums leading-none mb-1.5">{stats.payments_total}</div>
                <div className="text-[12px] text-slate-600">Created checkouts</div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5 shadow-[inset_0_2px_0_rgba(16,185,129,0.52),0_10px_28px_-12px_rgba(5,150,105,0.18)]">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Confirmed</div>
                <div className="text-[28px] font-bold tabular-nums leading-none mb-1.5 text-emerald-700">{stats.payments_confirmed}</div>
                <div className="text-[12px] text-slate-600">
                  {stats.payments_total ? `${Math.round((stats.payments_confirmed / stats.payments_total) * 100)}% completed` : 'Awaiting first claim'}
                </div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">SMS Received</div>
                <div className="text-[28px] font-bold tabular-nums leading-none mb-1.5">{stats.sms_total}</div>
                <div className="text-[12px] text-slate-600">{stats.sms_unparsed} not understood</div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Connected Phones</div>
                <div className="text-[28px] font-bold tabular-nums leading-none mb-1.5">{activeDevices.length}</div>
                <div className="text-[12px] text-slate-600">{merchants.length} merchant{merchants.length === 1 ? '' : 's'}</div>
              </div>
            </div>

            {(stats.pending_projects || 0) > 0 && (
              <section className="glass-surface rounded-[18px] px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-[inset_0_2px_0_rgba(245,158,11,0.55)]">
                <div>
                  <div className="text-[14px] font-bold text-slate-900">
                    {stats.pending_projects} project{stats.pending_projects === 1 ? '' : 's'} waiting for approval
                  </div>
                  <div className="text-[12.5px] text-slate-600">
                    Review and approve merchant integration projects to activate their API keys and Android pairing codes.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('projects')}
                  className="min-h-[38px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold whitespace-nowrap cursor-pointer"
                >
                  Review Projects
                </button>
              </section>
            )}

            <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-bold tracking-tight text-slate-900">Create User Account</h2>
                  <p className="text-[13px] text-slate-700 mt-0.5">
                    Create a username and password so a merchant or user can sign in. Only you can create or reset accounts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('merchants')}
                  className="text-[12.5px] font-semibold text-slate-800 hover:text-slate-950 hover:underline underline-offset-4 whitespace-nowrap cursor-pointer"
                >
                  View all accounts ({merchants.length})
                </button>
              </div>

              <form onSubmit={handleQuickCreateUser} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="qa-name" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Business / User Name
                    </label>
                    <input
                      id="qa-name"
                      type="text"
                      required
                      value={qaName}
                      onChange={(e) => setQaName(e.target.value)}
                      placeholder="e.g. Selam Coffee"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="qa-user" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Login Username
                    </label>
                    <input
                      id="qa-user"
                      type="text"
                      autoComplete="off"
                      required
                      value={qaUser}
                      onChange={(e) => setQaUser(e.target.value)}
                      placeholder="e.g. selamcoffee"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="qa-pass" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Login Password (min 6 chars)
                    </label>
                    <input
                      id="qa-pass"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={6}
                      value={qaPass}
                      onChange={(e) => setQaPass(e.target.value)}
                      placeholder="Set user password"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="qa-tname" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Telebirr Name (optional)
                    </label>
                    <input
                      id="qa-tname"
                      type="text"
                      value={qaTName}
                      onChange={(e) => setQaTName(e.target.value)}
                      placeholder="Full name on Telebirr"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="qa-tphone" className="block text-[12px] font-semibold text-slate-700 mb-1">
                      Telebirr Phone (optional)
                    </label>
                    <input
                      id="qa-tphone"
                      type="text"
                      value={qaTPhone}
                      onChange={(e) => setQaTPhone(e.target.value)}
                      placeholder="0911223344"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                    />
                  </div>
                </div>

                {qaErr && (
                  <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-red-50/90 border border-red-200 text-red-700 text-[12.5px] font-medium">
                    {qaErr}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <button
                    type="submit"
                    disabled={qaBusy}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{qaBusy ? 'Creating…' : 'Create User Account'}</span>
                  </button>
                </div>
              </form>

              {qaCreated && (
                <div className="glass-inset rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 text-[13px]">
                    <div className="font-bold text-emerald-800">
                      Account created for {qaCreated.name}
                    </div>
                    <div className="font-mono text-[12.5px] text-slate-800">
                      Username: <strong>{qaCreated.username}</strong> · Password: <strong>{qaCreated.password}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <CopyBtn
                      value={`Sign in: ${origin}/?login=1\nUsername: ${qaCreated.username}\nPassword: ${qaCreated.password}`}
                      label="login details"
                    />
                    <button
                      type="button"
                      onClick={() => setQaCreated(null)}
                      className="text-[12px] font-semibold text-slate-700 hover:text-slate-900 px-2 py-1 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-1">Master Admin Login</h2>
              <p className="text-[13px] text-slate-700 mb-3">Update your Master Admin username and passcode anytime.</p>
              <form onSubmit={handleSaveMaster} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label htmlFor="ma-u" className="block text-[12px] font-semibold text-slate-700 mb-1">Admin Username</label>
                  <input id="ma-u" value={maUser} onChange={(e) => setMaUser(e.target.value)} required className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white" />
                </div>
                <div>
                  <label htmlFor="ma-p" className="block text-[12px] font-semibold text-slate-700 mb-1">New Passcode (min 8 chars)</label>
                  <input id="ma-p" type="password" value={maPass} onChange={(e) => setMaPass(e.target.value)} required minLength={8} placeholder="Enter new passcode" className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white" />
                </div>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                  <button type="submit" className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold cursor-pointer">
                    Save Master Admin Login
                  </button>
                  {maMsg && <span className={`text-[13px] font-medium ${maMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{maMsg.text}</span>}
                </div>
              </form>
            </section>
          </>
        )}

        {tab === 'projects' && (
          <ProjectsSection
            mode="admin"
            projects={projects}
            merchants={merchants}
            apiCall={admApi}
            onRefresh={loadAll}
          />
        )}

        {tab === 'merchants' && (
          <>
            <div>
              <h1 className="text-[24px] font-bold tracking-tight leading-tight">Merchants &amp; Accounts</h1>
              <p className="text-[13.5px] text-slate-600 mt-0.5">Create merchant logins (username &amp; password), Telebirr/CBE details, and website API keys.</p>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Create new merchant</h2>
              <form onSubmit={handleCreateMerchant} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Business Name</label><input required value={mn} onChange={(e) => setMn(e.target.value)} placeholder="Selam Coffee" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Webhook URL (optional)</label><input value={mw} onChange={(e) => setMw(e.target.value)} placeholder="https://yoursite.com/webhook" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Login Username (optional)</label><input value={mu} onChange={(e) => setMu(e.target.value)} placeholder="e.g. selamcoffee" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Login Password (min 6 chars)</label><input type="password" value={mp} onChange={(e) => setMp(e.target.value)} placeholder="Create password for merchant" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr User Name</label><input value={mtn} onChange={(e) => setMtn(e.target.value)} placeholder="Full name on Telebirr" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr Phone Number</label><input value={mtp} onChange={(e) => setMtp(e.target.value)} placeholder="0911223344" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Name (optional)</label><input value={mcn} onChange={(e) => setMcn(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Account (optional)</label><input value={mca} onChange={(e) => setMca(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-slate-600 mb-1">Extra payment instructions (optional)</label>
                  <textarea rows={2} value={mi} onChange={(e) => setMi(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold cursor-pointer">Create merchant</button>
                  {mMsg && <span className={`text-[13px] font-medium ${mMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{mMsg.text}</span>}
                </div>
              </form>
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-4">
              <h2 className="text-[16px] font-bold tracking-tight">Registered merchants</h2>

              {editId && (
                <form onSubmit={handleSaveEdit} className="glass-inset rounded-xl p-4 space-y-3">
                  <div className="flex justify-between items-center"><h3 className="font-semibold text-[14.5px]">Edit merchant</h3><button type="button" onClick={() => setEditId(null)} className="glass-btn px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer">Cancel</button></div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Business Name</label><input required value={emName} onChange={(e) => setEmName(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Webhook URL</label><input value={emHook} onChange={(e) => setEmHook(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Login Username</label><input value={emUser} onChange={(e) => setEmUser(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">New Password (leave blank to keep)</label><input type="password" value={emPass} onChange={(e) => setEmPass(e.target.value)} placeholder="Min 6 chars" className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr Name</label><input value={emTName} onChange={(e) => setEmTName(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr Phone</label><input value={emTPhone} onChange={(e) => setEmTPhone(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Name</label><input value={emCName} onChange={(e) => setEmCName(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                    <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Account</label><input value={emCAcc} onChange={(e) => setEmCAcc(e.target.value)} className="w-full min-h-[38px] px-3 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                  </div>
                  <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Extra instructions</label><textarea rows={2} value={emInst} onChange={(e) => setEmInst(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white/70 border border-slate-900/10 text-[13px]" /></div>
                  <div className="flex items-center gap-3">
                    <button type="submit" className="min-h-[38px] px-4 rounded-xl bg-slate-900 text-white text-[12.5px] font-semibold cursor-pointer">Save changes</button>
                    {emMsg && <span className="text-[12.5px] text-red-700 font-medium">{emMsg}</span>}
                  </div>
                </form>
              )}

              {connecting && (
                <div className="glass-inset rounded-xl p-4 space-y-3">
                  <div className="flex justify-between items-center"><h3 className="font-semibold text-[14.5px]">Connect · {connecting.name}</h3><button type="button" onClick={() => setConnectId(null)} className="glass-btn px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer">Close</button></div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[12.5px]">
                    <div><div className="text-slate-500 font-semibold mb-1">Server URL</div><div className="flex items-center gap-2"><code className="font-mono break-all">{origin}</code><CopyBtn value={origin} label="server URL" /></div></div>
                    <div><div className="text-slate-500 font-semibold mb-1">Login Username</div><div className="font-mono">{connecting.username || 'No login set'}</div></div>
                    <div className="md:col-span-2"><div className="text-slate-500 font-semibold mb-1">API Key</div><div className="flex items-center justify-between gap-2"><code className="font-mono break-all">{connecting.api_key}</code><CopyBtn value={connecting.api_key} label="API key" /></div></div>
                    <div className="md:col-span-2"><div className="text-slate-500 font-semibold mb-1">Webhook Secret</div><div className="flex items-center justify-between gap-2"><code className="font-mono break-all">{connecting.webhook_secret}</code><CopyBtn value={connecting.webhook_secret} label="webhook secret" /></div></div>
                    {connDevice && <div className="md:col-span-2"><div className="text-slate-500 font-semibold mb-1">Phone Key ({connDevice.name})</div><div className="flex items-center justify-between gap-2"><code className="font-mono break-all">{connDevice.device_key}</code><CopyBtn value={connDevice.device_key} label="device key" /></div></div>}
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    <button type="button" onClick={async () => { try { const r = await admApi(`merchants/${connecting.id}/test-webhook`, {}); setConnMsg(r.ok ? `Webhook delivered (HTTP ${r.status})` : `Failed: ${r.error}`); } catch (e) { setConnMsg((e as Error).message); } }} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[12px] font-semibold cursor-pointer">Test Webhook</button>
                    {confirmRotateId === connecting.id ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await admApi(`merchants/${connecting.id}/rotate-keys`, { target: 'api_key' });
                              setConfirmRotateId(null);
                              setConnMsg('API key rotated. Update any connected apps with the new key.');
                              await loadAll();
                            } catch (e) {
                              setConfirmRotateId(null);
                              setConnMsg((e as Error).message);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[12px] font-semibold cursor-pointer"
                        >
                          Confirm Rotate
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRotateId(null)}
                          className="glass-btn px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRotateId(connecting.id)}
                        className="glass-btn px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer"
                      >
                        Rotate API Key
                      </button>
                    )}
                  </div>
                  {connMsg && <div className="text-[12.5px] font-medium text-slate-700">{connMsg}</div>}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10">
                      <th className="py-2.5 pr-3 font-semibold">Merchant</th>
                      <th className="py-2.5 pr-3 font-semibold">Telebirr</th>
                      <th className="py-2.5 pr-3 font-semibold">API key</th>
                      <th className="py-2.5 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {merchants.map((m) => (
                      <tr key={m.id} className="border-b border-slate-900/6 hover:bg-white/30">
                        <td className="py-2.5 pr-3"><strong>{m.name}</strong><div className="font-mono text-[11.5px] text-slate-500">{m.username ? `@${m.username}` : 'No login'} · {m.id}</div></td>
                        <td className="py-2.5 pr-3">{m.telebirr_phone ? <><div>{m.telebirr_name || '—'}</div><div className="font-mono text-[12px]">{m.telebirr_phone}</div></> : <span className="text-slate-400">Not set</span>}</td>
                        <td className="py-2.5 pr-3"><div className="flex items-center gap-1.5"><code className="font-mono text-[11.5px]">{m.api_key.slice(0, 14)}…</code><CopyBtn value={m.api_key} label="API key" /></div></td>
                        <td className="py-2.5 whitespace-nowrap">
                          <div className="flex gap-1.5">
                            <button type="button" onClick={() => setConnectId(m.id)} className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[12px] font-semibold cursor-pointer">Connect</button>
                            <button type="button" onClick={() => startEdit(m)} className="glass-btn px-2.5 py-1 rounded-lg text-[12px] font-semibold cursor-pointer">Edit</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {merchants.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No merchants yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'phones' && (
          <>
            <div><h1 className="text-[24px] font-bold tracking-tight">Phones &amp; Devices</h1><p className="text-[13.5px] text-slate-600 mt-0.5">Issue or revoke device keys for Android SMS forwarder phones.</p></div>
            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold mb-3">Add a phone</h2>
              <form onSubmit={handleAddPhone} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Merchant</label><select value={dm} onChange={(e) => setDm(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]">{merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Phone name</label><input value={dn} onChange={(e) => setDn(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
                <button type="submit" className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-[13px] font-semibold cursor-pointer">Create device key</button>
              </form>
              {dMsg && <p className="mt-2 text-[13px] text-slate-700 font-medium">{dMsg}</p>}
            </section>
            <section className="glass-surface rounded-[18px] p-5 sm:p-6 overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead><tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10"><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Merchant</th><th className="py-2 pr-3">Device key</th><th className="py-2 pr-3">Status</th><th className="py-2">Actions</th></tr></thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id} className="border-b border-slate-900/6">
                      <td className="py-2.5 pr-3 font-semibold">{d.name}</td>
                      <td className="py-2.5 pr-3">{d.merchant_name}</td>
                      <td className="py-2.5 pr-3"><div className="flex items-center gap-2"><code className="font-mono text-[12px] break-all">{d.device_key}</code><CopyBtn value={d.device_key} label="device key" /></div></td>
                      <td className="py-2.5 pr-3 font-semibold"><span className={d.revoked_at ? 'text-red-700' : 'text-emerald-700'}>{d.revoked_at ? 'Revoked' : 'Active'}</span></td>
                      <td className="py-2.5">{d.revoked_at ? '—' : <button type="button" onClick={() => handleRevoke(d.id)} className="glass-btn px-2.5 py-1 rounded-lg text-[12px] font-semibold cursor-pointer">Revoke</button>}</td>
                    </tr>
                  ))}
                  {devices.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">No phones yet.</td></tr>}
                </tbody>
              </table>
            </section>
          </>
        )}

        {tab === 'payments' && (
          <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex gap-1.5 flex-wrap">
                {(['all', 'pending', 'confirmed', 'expired'] as const).map((f) => (
                  <button key={f} type="button" onClick={() => setPayFilter(f)} className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold capitalize cursor-pointer ${payFilter === f ? 'bg-slate-900 text-white' : 'glass-btn text-slate-700'}`}>{f}</button>
                ))}
              </div>
              <input value={payQ} onChange={(e) => setPayQ(e.target.value)} placeholder="Search merchant, ref, txn ID…" className="w-full sm:w-[260px] min-h-[36px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13px]" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead><tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10"><th className="py-2 pr-3">Created</th><th className="py-2 pr-3">Merchant</th><th className="py-2 pr-3">Ref</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Txn no.</th><th className="py-2">Link</th></tr></thead>
                <tbody>
                  {filteredPayments.map((p) => (
                    <tr key={p.id} className="border-b border-slate-900/6">
                      <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{fmt(p.created_at)}</td>
                      <td className="py-2.5 pr-3">{p.merchant_name}</td>
                      <td className="py-2.5 pr-3">{p.reference || '—'}</td>
                      <td className="py-2.5 pr-3 font-semibold tabular-nums whitespace-nowrap">{p.amount} {p.currency}</td>
                      <td className="py-2.5 pr-3 capitalize font-semibold"><span className={p.status === 'confirmed' ? 'text-emerald-700' : p.status === 'expired' ? 'text-red-700' : 'text-amber-700'}>{p.status}</span></td>
                      <td className="py-2.5 pr-3 font-mono text-[12px]">{p.txn_id || '—'}</td>
                      <td className="py-2.5"><a href={`/pay/${encodeURIComponent(p.id)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-slate-800 hover:underline">Open<ExternalLink className="w-3 h-3" /></a></td>
                    </tr>
                  ))}
                  {filteredPayments.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">No payments yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'sms' && (
          <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="flex gap-1.5 flex-wrap">
                {(['all', 'parsed', 'unparsed', 'used'] as const).map((f) => (
                  <button key={f} type="button" onClick={() => setSmsFilter(f)} className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold capitalize cursor-pointer ${smsFilter === f ? 'bg-slate-900 text-white' : 'glass-btn text-slate-700'}`}>{f === 'unparsed' ? 'Not understood' : f}</button>
                ))}
              </div>
              <input value={smsQ} onChange={(e) => setSmsQ(e.target.value)} placeholder="Search sender, txn ID, text…" className="w-full sm:w-[260px] min-h-[36px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13px]" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead><tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10"><th className="py-2 pr-3">Received</th><th className="py-2 pr-3">Phone</th><th className="py-2 pr-3">Sender</th><th className="py-2 pr-3">Parsed</th><th className="py-2">Message</th></tr></thead>
                <tbody>
                  {filteredSms.map((s) => (
                    <tr key={s.id} className="border-b border-slate-900/6 align-top">
                      <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{fmt(s.received_at)}</td>
                      <td className="py-2.5 pr-3">{s.device_name}</td>
                      <td className="py-2.5 pr-3">{s.sender || '—'}</td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">{s.parsed ? <><span className="font-semibold capitalize">{s.provider}</span> · {s.amount}<div className="font-mono text-[11.5px]">{s.txn_id}</div></> : <span className="text-red-700 font-semibold text-[12px]">Not understood</span>}</td>
                      <td className="py-2.5 text-[12.5px] text-slate-700 max-w-[340px] break-words">{s.body}</td>
                    </tr>
                  ))}
                  {filteredSms.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">No SMS messages yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === 'test' && (
          <div className="space-y-4">
            <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-3">
              <h2 className="text-[16px] font-bold">1. Create a test payment</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Merchant</label><select value={tm} onChange={(e) => setTm(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]">{merchants.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Amount (ETB)</label><input type="number" value={ta} onChange={(e) => setTa(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
              </div>
              <button type="button" onClick={async () => { try { const r = await admApi('payments', { merchant_id: tm, amount: Number(ta), reference: 'admin-test' }); setTPayOut({ text: r.checkout_url, url: r.checkout_url }); } catch (e) { setTPayOut({ text: (e as Error).message }); } }} className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-[13px] font-semibold cursor-pointer">Create payment</button>
              {tPayOut && <div className="glass-inset rounded-xl p-3 text-[13px] flex flex-wrap items-center justify-between gap-2"><code className="font-mono break-all">{tPayOut.text}</code>{tPayOut.url && <a href={tPayOut.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline whitespace-nowrap">Open checkout ↗</a>}</div>}
            </section>
            <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-3">
              <h2 className="text-[16px] font-bold">2. Simulate incoming SMS</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Phone</label><select value={sd} onChange={(e) => setSd(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]">{activeDevices.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.merchant_name})</option>)}</select></div>
                <div><label className="block text-[12px] font-semibold text-slate-600 mb-1">Sender ID</label><input value={ss} onChange={(e) => setSs(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px]" /></div>
              </div>
              <textarea rows={3} value={sb} onChange={(e) => setSb(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-white/60 border border-slate-900/10 text-[13px]" />
              <button type="button" onClick={async () => { try { const r = await admApi('simulate-sms', { device_id: sd, sender: ss, body: sb }); setTSmsOut(r.duplicate ? 'Duplicate transaction number.' : r.parsed ? `Understood ✓ ${r.provider} · ${r.amount} · ${r.txn_id}` : 'Not understood by parser.'); } catch (e) { setTSmsOut((e as Error).message); } }} className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-[13px] font-semibold cursor-pointer">Send SMS</button>
              {tSmsOut && <div className="glass-inset rounded-xl p-3 text-[13px]">{tSmsOut}</div>}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

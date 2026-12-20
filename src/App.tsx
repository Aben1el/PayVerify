import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  LayoutGrid,
  CreditCard,
  Smartphone,
  MessageSquare,
  Plug,
  Eye,
  EyeOff,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  LogOut,
  Plus,
  FolderKanban,
} from 'lucide-react';
import AdminConsole from './AdminConsole';
import ProjectsSection, { type ProjectItem } from './ProjectsSection';
import LandingPage from './LandingPage';

type Tab = 'overview' | 'projects' | 'payments' | 'phones' | 'sms' | 'connect';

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
  has_password?: boolean;
  created_at: number;
}

interface Device {
  id: string;
  merchant_id: string;
  name: string;
  device_key: string;
  last_seen_at: number | null;
  revoked_at: number | null;
  created_at: number;
}

interface Payment {
  id: string;
  reference: string | null;
  amount: number;
  currency: string;
  provider: string | null;
  status: string;
  txn_id: string | null;
  attempts: number;
  created_at: number;
  expires_at: number;
  confirmed_at: number | null;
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

interface WebhookLog {
  id: number;
  event: string;
  url: string;
  status_code: number | null;
  ok: boolean;
  error: string | null;
  created_at: number;
}

interface OverviewData {
  merchant: Merchant;
  storageMode: string;
  stats: {
    payments_total: number;
    payments_confirmed: number;
    sms_total: number;
    sms_unparsed: number;
    active_devices: number;
  };
  devices: Device[];
  projects?: ProjectItem[];
  payments: Payment[];
  sms: SmsRow[];
  webhooks: WebhookLog[];
}

function formatDate(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
      className="glass-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-semibold text-slate-800 whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer"
    >
      {copied ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3 opacity-70" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

const NAV_ITEMS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'phones', label: 'Phones', icon: Smartphone },
  { id: 'sms', label: 'SMS log', icon: MessageSquare },
  { id: 'connect', label: 'Connect', icon: Plug },
];

export default function App() {
  // Session token kept strictly in React memory (never localStorage / sessionStorage)
  const [token, setToken] = useState<string>('');
  const [authRole, setAuthRole] = useState<'admin' | 'merchant' | null>(null);
  const [adminUser, setAdminUser] = useState<string>('');
  const [data, setData] = useState<OverviewData | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [refreshing, setRefreshing] = useState(false);

  // Sign-in form state
  const [showHome, setShowHome] = useState(false);
  const [showLogin, setShowLogin] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('login') === '1';
    } catch {
      return false;
    }
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  // Payments tab state
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payProvider, setPayProvider] = useState('');
  const [payReturn, setPayReturn] = useState('');
  const [payProjectId, setPayProjectId] = useState('');
  const [payCreating, setPayCreating] = useState(false);
  const [payResult, setPayResult] = useState<{ url?: string; error?: string } | null>(null);
  const [payFilter, setPayFilter] = useState<'all' | 'pending' | 'confirmed' | 'expired'>('all');
  const [paySearch, setPaySearch] = useState('');

  // Phones tab state
  const [phoneName, setPhoneName] = useState('Shop phone');
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneMsg, setPhoneMsg] = useState('');

  // SMS log state
  const [smsFilter, setSmsFilter] = useState<'all' | 'parsed' | 'unparsed' | 'used'>('all');
  const [smsSearch, setSmsSearch] = useState('');

  // Connect / Settings state
  const [sName, setSName] = useState('');
  const [sTName, setSTName] = useState('');
  const [sTPhone, setSTPhone] = useState('');
  const [sCName, setSCName] = useState('');
  const [sCAcc, setSCAcc] = useState('');
  const [sWebhook, setSWebhook] = useState('');
  const [sInst, setSInst] = useState('');
  const [sSaving, setSSaving] = useState(false);
  const [sMsg, setSMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [connMsg, setConnMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [connBusy, setConnBusy] = useState(false);

  // Change password state
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const syncSettingsFromMerchant = useCallback((m: Merchant) => {
    setSName(m.name || '');
    setSTName(m.telebirr_name || '');
    setSTPhone(m.telebirr_phone || '');
    setSCName(m.cbe_name || '');
    setSCAcc(m.cbe_account || '');
    setSWebhook(m.webhook_url || '');
    setSInst(m.pay_instructions || '');
  }, []);

  const apiCall = useCallback(
    async (path: string, opts: { method?: string; body?: unknown; authToken?: string } = {}) => {
      const t = opts.authToken ?? token;
      const res = await fetch(path, {
        method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
        headers: {
          'Content-Type': 'application/json',
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401 && t) {
        setToken('');
        setData(null);
        setAuthError('Your session expired. Please sign in again.');
        throw new Error('session expired');
      }
      if (!res.ok) {
        throw new Error(json.error || 'Request failed');
      }
      return json;
    },
    [token],
  );

  const loadOverview = useCallback(
    async (authToken?: string, syncForm = false) => {
      setRefreshing(true);
      try {
        const ov: OverviewData = await apiCall('/api/portal/overview', { authToken });
        setData(ov);
        if (syncForm) syncSettingsFromMerchant(ov.merchant);
      } finally {
        setRefreshing(false);
      }
    },
    [apiCall, syncSettingsFromMerchant],
  );

  useEffect(() => {
    if (tab === 'connect' && data?.merchant) {
      syncSettingsFromMerchant(data.merchant);
    }
  }, [tab, data?.merchant?.id]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(json.error || 'Invalid username or password.');
        return;
      }
      if (json.role === 'admin') {
        setAuthRole('admin');
        setAdminUser(json.username || username.trim());
        setToken(json.token);
        setPassword('');
        setShowHome(false);
        return;
      }
      setAuthRole('merchant');
      setToken(json.token);
      setPassword('');
      setShowHome(false);
      setTab('overview');
      await loadOverview(json.token, true);
    } catch {
      setAuthError('Could not reach the server. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      if (token) {
        await fetch(authRole === 'admin' ? '/admin/logout' : '/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch {
      // clear local state regardless
    }
    setToken('');
    setAuthRole(null);
    setAdminUser('');
    setData(null);
    setShowHome(false);
    setShowLogin(false);
    setPassword('');
    setAuthError('');
    setPayResult(null);
    setSMsg(null);
    setConnMsg(null);
    setPwMsg(null);
  };

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayResult(null);
    const amt = Number(payAmount);
    if (!(amt > 0)) {
      setPayResult({ error: 'Enter an amount greater than 0.' });
      return;
    }
    setPayCreating(true);
    try {
      const created = await apiCall('/api/portal/payments', {
        body: {
          amount: amt,
          reference: payRef.trim() || undefined,
          provider: payProvider || undefined,
          return_url: payReturn.trim() || undefined,
          project_id: payProjectId || undefined,
        },
      });
      setPayResult({ url: created.checkout_url });
      setPayAmount('');
      setPayRef('');
      await loadOverview();
    } catch (err) {
      setPayResult({ error: (err as Error).message });
    } finally {
      setPayCreating(false);
    }
  };

  const handleAddPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setPhoneMsg('');
    setPhoneBusy(true);
    try {
      await apiCall('/api/portal/devices', { body: { name: phoneName.trim() || 'Shop phone' } });
      setPhoneName('Shop phone');
      setPhoneMsg('Phone key created.');
      await loadOverview();
    } catch (err) {
      setPhoneMsg((err as Error).message);
    } finally {
      setPhoneBusy(false);
    }
  };

  const handleRevokePhone = async (id: string) => {
    setPhoneMsg('');
    try {
      await apiCall(`/api/portal/devices/${encodeURIComponent(id)}/revoke`, { body: {} });
      await loadOverview();
    } catch (err) {
      setPhoneMsg((err as Error).message);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSMsg(null);
    setSSaving(true);
    try {
      const updated: Merchant = await apiCall('/api/portal/settings', {
        method: 'PATCH',
        body: {
          name: sName,
          telebirr_name: sTName,
          telebirr_phone: sTPhone,
          cbe_name: sCName,
          cbe_account: sCAcc,
          webhook_url: sWebhook,
          pay_instructions: sInst,
        },
      });
      setData((prev) => (prev ? { ...prev, merchant: updated } : prev));
      syncSettingsFromMerchant(updated);
      setSMsg({ ok: true, text: 'Account settings saved.' });
    } catch (err) {
      setSMsg({ ok: false, text: (err as Error).message });
    } finally {
      setSSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    setConnMsg(null);
    setConnBusy(true);
    try {
      const r = await apiCall('/api/portal/test-webhook', { body: {} });
      setConnMsg({
        ok: Boolean(r.ok),
        text: r.ok
          ? `Webhook delivered (HTTP ${r.status}) to ${r.webhook_url}`
          : `Webhook failed (${r.error || 'unknown error'})`,
      });
      await loadOverview();
    } catch (err) {
      setConnMsg({ ok: false, text: (err as Error).message });
    } finally {
      setConnBusy(false);
    }
  };

  const handleRotate = async (target: 'api_key' | 'webhook_secret') => {
    setConnMsg(null);
    setConnBusy(true);
    try {
      const updated: Merchant = await apiCall('/api/portal/rotate-keys', { body: { target } });
      setData((prev) => (prev ? { ...prev, merchant: updated } : prev));
      setConnMsg({
        ok: true,
        text: target === 'api_key' ? 'API key rotated.' : 'Webhook secret rotated.',
      });
    } catch (err) {
      setConnMsg({ ok: false, text: (err as Error).message });
    } finally {
      setConnBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPass.length < 6) {
      setPwMsg({ ok: false, text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPass !== newPass2) {
      setPwMsg({ ok: false, text: 'New passwords do not match.' });
      return;
    }
    setPwBusy(true);
    try {
      await apiCall('/api/portal/password', {
        body: { current_password: curPass, new_password: newPass },
      });
      setCurPass('');
      setNewPass('');
      setNewPass2('');
      setPwMsg({ ok: true, text: 'Password updated. Other active sessions were signed out.' });
    } catch (err) {
      setPwMsg({ ok: false, text: (err as Error).message });
    } finally {
      setPwBusy(false);
    }
  };

  // ---------- Return to Landing Page while keeping session signed in ----------
  if (token && (authRole === 'admin' || data) && showHome) {
    return (
      <LandingPage
        isSignedIn
        onOpenLogin={() => setShowHome(false)}
      />
    );
  }

  // ---------- Signed-in Master Admin ----------
  if (token && authRole === 'admin') {
    return (
      <AdminConsole
        token={token}
        username={adminUser}
        onLogout={handleLogout}
        onGoHome={() => setShowHome(true)}
        onExpired={() => {
          setToken('');
          setAuthRole(null);
          setAdminUser('');
          setShowHome(false);
          setAuthError('Your session expired. Please sign in again.');
        }}
      />
    );
  }

  // ---------- Signed-out screen ----------
  if (!token || !data) {
    if (!showLogin) {
      return <LandingPage onOpenLogin={() => { setAuthError(''); setShowLogin(true); }} />;
    }

    return (
      <div className="ambient-canvas min-h-screen flex flex-col text-slate-900">
        <div className="sticky top-3.5 z-40 px-4 pt-3.5 flex justify-center">
          <header className="glass-nav w-full max-w-[1120px] min-h-[54px] px-4 py-2 rounded-2xl flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => { setAuthError(''); setShowLogin(false); }}
              className="inline-flex items-center gap-2 font-bold text-[15px] tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>PayVerify</span>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => { setAuthError(''); setShowLogin(false); }}
                className="glass-btn px-3.5 py-1.5 rounded-xl text-[12.5px] font-semibold text-slate-800 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                Back to overview
              </button>
            </div>
          </header>
        </div>

        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="glass-surface w-full max-w-[420px] rounded-[22px] p-7 sm:p-8">
            <div className="flex items-center gap-2.5 mb-2">
              <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <h1 className="text-[22px] font-bold tracking-tight leading-tight">Sign in</h1>
                <p className="text-[13px] text-slate-600">PayVerify SMS portal</p>
              </div>
            </div>

            <p className="text-[13.5px] text-slate-600 mt-4 mb-5 leading-relaxed">
              Sign in with the username and password given to you by your admin.
            </p>

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  className="w-full min-h-[42px] px-3.5 py-2.5 rounded-xl bg-white/60 border border-slate-900/10 text-[14px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/85 focus:border-slate-900/35 focus:ring-2 focus:ring-slate-900/10 transition"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-[12.5px] font-semibold text-slate-700 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full min-h-[42px] pl-3.5 pr-11 py-2.5 rounded-xl bg-white/60 border border-slate-900/10 text-[14px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white/85 focus:border-slate-900/35 focus:ring-2 focus:ring-slate-900/10 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white/60 transition cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-red-50/85 border border-red-200 text-red-700 text-[13px] font-medium"
                >
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full min-h-[44px] rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60 text-white text-[14px] font-semibold shadow-sm transition cursor-pointer"
              >
                {authLoading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>

            <div className="mt-6 pt-4 border-t border-slate-900/8 text-[12.5px] text-slate-600 leading-relaxed">
              Need an account or forgot your password? Accounts are created by the master admin — ask your admin to set up or reset your login.
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ---------- Signed-in Merchant Portal ----------
  const { merchant, stats, devices, payments, sms, webhooks } = data;
  const projects = data.projects || [];
  const activeProjects = projects.filter((p) => p.status === 'active');
  const origin = window.location.origin;
  const hasAccounts = Boolean(merchant.telebirr_phone || merchant.cbe_account);
  const hasPhone = stats.active_devices > 0;
  const hasConfirmed = stats.payments_confirmed > 0;
  const completionPct = stats.payments_total
    ? Math.round((stats.payments_confirmed / stats.payments_total) * 100)
    : 0;

  const filteredPayments = payments.filter((p) => {
    if (payFilter !== 'all' && p.status !== payFilter) return false;
    const q = paySearch.trim().toLowerCase();
    if (!q) return true;
    return [p.id, p.reference, p.txn_id, p.provider, p.status].some((v) =>
      String(v || '').toLowerCase().includes(q),
    );
  });

  const filteredSms = sms.filter((s) => {
    if (smsFilter === 'parsed' && !s.parsed) return false;
    if (smsFilter === 'unparsed' && s.parsed) return false;
    if (smsFilter === 'used' && !s.claimed_payment_id) return false;
    const q = smsSearch.trim().toLowerCase();
    if (!q) return true;
    return [s.sender, s.body, s.txn_id, s.device_name, s.provider].some((v) =>
      String(v || '').toLowerCase().includes(q),
    );
  });

  const apiSnippet = `// 1. Test connection & read Telebirr / CBE account details
const ping = await fetch('${origin}/api/v1/ping', {
  headers: { 'Authorization': 'Bearer ${merchant.api_key}' }
}).then(r => r.json());

// 2. Create a payment & redirect customer to checkout_url
const payment = await fetch('${origin}/api/v1/payments', {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer ${merchant.api_key}',
    'Idempotency-Key': 'order-1042',
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    amount: 100,
    reference: 'order-1042',
    provider: 'telebirr',
    return_url: 'https://yourwebsite.com/thank-you'
  })
}).then(r => r.json());`;

  return (
    <div className="ambient-canvas min-h-screen text-slate-900 pb-16">
      <div className="sticky top-3.5 z-40 px-4 pt-3.5 flex justify-center">
        <header className="glass-nav w-full max-w-[1040px] min-h-[52px] px-3 py-1.5 rounded-2xl flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowHome(true)}
              title="Back to home"
              className="inline-flex items-center gap-2 font-bold text-[14.5px] tracking-tight text-slate-900 whitespace-nowrap shrink-0 px-1.5 py-1 hover:opacity-80 transition cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>PayVerify</span>
            </button>
            <span className="hidden md:block w-px h-[18px] bg-slate-900/15" aria-hidden="true" />
          </div>

          <nav className="flex items-center justify-center gap-1 flex-wrap order-3 md:order-2 w-full md:w-auto" aria-label="Portal sections">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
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
            {merchant.username && (
              <span className="hidden sm:inline text-[12.5px] font-medium text-slate-600 font-mono whitespace-nowrap">
                @{merchant.username}
              </span>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-[10px] bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>Log out</span>
            </button>
          </div>
        </header>
      </div>

      <main className="max-w-[1040px] mx-auto px-4 pt-6 space-y-4">
        {tab === 'overview' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[24px] sm:text-[26px] font-bold tracking-tight leading-tight">
                  {merchant.name}
                </h1>
                <p className="text-[13.5px] text-slate-600 mt-0.5">
                  {merchant.telebirr_phone
                    ? `Telebirr: ${merchant.telebirr_name || merchant.name} · ${merchant.telebirr_phone}`
                    : 'Add your Telebirr phone number in Connect to show it on checkout pages.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => loadOverview()}
                  className="glass-btn inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('connect')}
                  className="glass-btn inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Connect Site</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('payments')}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Payment</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Total Payments</div>
                <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mb-1.5">{stats.payments_total}</div>
                <div className="text-[12px] text-slate-600">Checkout links created</div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5 shadow-[inset_0_2px_0_rgba(16,185,129,0.52),0_10px_28px_-12px_rgba(5,150,105,0.18)]">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Confirmed</div>
                <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mb-1.5 text-emerald-700">{stats.payments_confirmed}</div>
                <div className="text-[12px] text-slate-600">
                  {stats.payments_total ? `${completionPct}% completed` : 'Waiting for first payment'}
                </div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">SMS Received</div>
                <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mb-1.5">{stats.sms_total}</div>
                <div className="text-[12px] text-slate-600">{stats.sms_unparsed} not understood</div>
              </div>
              <div className="glass-surface rounded-2xl p-4 sm:p-5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">Active Phones</div>
                <div className="text-[28px] font-bold tracking-tight tabular-nums leading-none mb-1.5">{stats.active_devices}</div>
                <div className="text-[12px] text-slate-600">{devices.length} total registered</div>
              </div>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16.5px] font-bold tracking-tight mb-1">Quick setup checklist</h2>
              <p className="text-[13px] text-slate-600 mb-3.5">Complete these three steps to start confirming payments automatically.</p>
              <div className="space-y-2">
                <div className="glass-inset rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-[13.5px]">
                    <span className="font-semibold text-slate-600 w-5">{hasAccounts ? '✓' : '1.'}</span>
                    <span className={hasAccounts ? 'line-through text-emerald-700 font-medium opacity-85' : 'text-slate-800'}>
                      Save your Telebirr user name, phone number, or CBE account
                    </span>
                  </div>
                  <button type="button" onClick={() => setTab('connect')} className="glass-btn px-3 py-1.5 rounded-lg text-[12.5px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer">
                    {hasAccounts ? 'Edit' : 'Open Connect'}
                  </button>
                </div>
                <div className="glass-inset rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-[13.5px]">
                    <span className="font-semibold text-slate-600 w-5">{hasPhone ? '✓' : '2.'}</span>
                    <span className={hasPhone ? 'line-through text-emerald-700 font-medium opacity-85' : 'text-slate-800'}>
                      Create a device key (<code className="font-mono text-[12px]">dk_...</code>) for your Android SMS phone
                    </span>
                  </div>
                  <button type="button" onClick={() => setTab('phones')} className="glass-btn px-3 py-1.5 rounded-lg text-[12.5px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer">
                    {hasPhone ? 'Manage' : 'Add Phone'}
                  </button>
                </div>
                <div className="glass-inset rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-[13.5px]">
                    <span className="font-semibold text-slate-600 w-5">{hasConfirmed ? '✓' : '3.'}</span>
                    <span className={hasConfirmed ? 'line-through text-emerald-700 font-medium opacity-85' : 'text-slate-800'}>
                      Create a payment link and verify your first transaction
                    </span>
                  </div>
                  <button type="button" onClick={() => setTab('payments')} className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-semibold whitespace-nowrap cursor-pointer">
                    Open Payments
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {tab === 'projects' && (
          <ProjectsSection
            mode="merchant"
            projects={projects}
            defaultTelebirrName={merchant.telebirr_name}
            defaultTelebirrPhone={merchant.telebirr_phone}
            apiCall={(path, body, method) => apiCall(path, { body, method })}
            onRefresh={() => loadOverview()}
          />
        )}

        {tab === 'payments' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[24px] font-bold tracking-tight leading-tight">Payments</h1>
                <p className="text-[13.5px] text-slate-600 mt-0.5 tabular-nums">Showing latest {payments.length} payment links</p>
              </div>
              <button
                type="button"
                onClick={() => loadOverview()}
                className="glass-btn inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Create a payment link</h2>
              <form onSubmit={handleCreatePayment} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {activeProjects.length > 0 && (
                    <div className="sm:col-span-2 lg:col-span-4">
                      <label htmlFor="p-proj" className="block text-[12px] font-semibold text-slate-600 mb-1">Integration Project (optional)</label>
                      <select
                        id="p-proj"
                        value={payProjectId}
                        onChange={(e) => setPayProjectId(e.target.value)}
                        className="w-full sm:max-w-[360px] min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                      >
                        <option value="">Default merchant account</option>
                        {activeProjects.map((pr) => (
                          <option key={pr.id} value={pr.id}>
                            {pr.name} ({pr.environment === 'test' ? 'Sandbox' : 'Live'})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div>
                    <label htmlFor="p-amount" className="block text-[12px] font-semibold text-slate-600 mb-1">Amount (ETB)</label>
                    <input
                      id="p-amount"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder="100"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-ref" className="block text-[12px] font-semibold text-slate-600 mb-1">Reference (optional)</label>
                    <input
                      id="p-ref"
                      type="text"
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder="order-1042"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                    />
                  </div>
                  <div>
                    <label htmlFor="p-prov" className="block text-[12px] font-semibold text-slate-600 mb-1">Provider (optional)</label>
                    <select
                      id="p-prov"
                      value={payProvider}
                      onChange={(e) => setPayProvider(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                    >
                      <option value="">Any (Telebirr or CBE)</option>
                      <option value="telebirr">Telebirr</option>
                      <option value="cbe">CBE</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="p-ret" className="block text-[12px] font-semibold text-slate-600 mb-1">Return URL (optional)</label>
                    <input
                      id="p-ret"
                      type="url"
                      value={payReturn}
                      onChange={(e) => setPayReturn(e.target.value)}
                      placeholder="https://yoursite.com/done"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={payCreating}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{payCreating ? 'Creating…' : 'Create checkout link'}</span>
                </button>
              </form>

              {payResult?.error && (
                <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-red-50/85 border border-red-200 text-red-700 text-[13px]">
                  {payResult.error}
                </div>
              )}
              {payResult?.url && (
                <div className="mt-3 glass-inset rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-emerald-700 uppercase tracking-wide mb-0.5">Checkout link ready</div>
                    <code className="text-[12.5px] break-all font-mono">{payResult.url}</code>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <CopyButton value={payResult.url} label="checkout link" />
                    <a
                      href={payResult.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-slate-900 text-white text-[11.5px] font-semibold whitespace-nowrap"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'pending', 'confirmed', 'expired'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPayFilter(f)}
                      className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold capitalize transition cursor-pointer ${
                        payFilter === f ? 'bg-slate-900 text-white' : 'glass-btn text-slate-700'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={paySearch}
                  onChange={(e) => setPaySearch(e.target.value)}
                  placeholder="Search reference or txn ID…"
                  className="w-full sm:w-[260px] min-h-[36px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13px] focus:outline-none focus:bg-white/85"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10">
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Created</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Ref</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Amount</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Status</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Txn no.</th>
                      <th className="py-2.5 font-semibold whitespace-nowrap">Checkout</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayments.map((p) => (
                      <tr key={p.id} className="border-b border-slate-900/6 hover:bg-white/30">
                        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{formatDate(p.created_at)}</td>
                        <td className="py-2.5 pr-3">{p.reference || '—'}</td>
                        <td className="py-2.5 pr-3 tabular-nums font-semibold whitespace-nowrap">
                          {p.amount} {p.currency}
                        </td>
                        <td className="py-2.5 pr-3 capitalize font-semibold whitespace-nowrap">
                          <span
                            className={
                              p.status === 'confirmed'
                                ? 'text-emerald-700'
                                : p.status === 'expired'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[12px]">{p.txn_id || '—'}</td>
                        <td className="py-2.5 whitespace-nowrap">
                          <a
                            href={`/pay/${encodeURIComponent(p.id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-slate-800 hover:underline"
                          >
                            <span>Open</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </td>
                      </tr>
                    ))}
                    {filteredPayments.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-6 text-slate-500 text-center">No matching payments yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'phones' && (
          <>
            <div>
              <h1 className="text-[24px] font-bold tracking-tight leading-tight">Phones</h1>
              <p className="text-[13.5px] text-slate-600 mt-0.5">Generate device keys for the Android SMS forwarding app.</p>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Add a phone</h2>
              <form onSubmit={handleAddPhone} className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[220px]">
                  <label htmlFor="ph-name" className="block text-[12px] font-semibold text-slate-600 mb-1">Phone name</label>
                  <input
                    id="ph-name"
                    type="text"
                    value={phoneName}
                    onChange={(e) => setPhoneName(e.target.value)}
                    placeholder="Shop phone"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85"
                  />
                </div>
                <button
                  type="submit"
                  disabled={phoneBusy}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create device key</span>
                </button>
              </form>
              {phoneMsg && <p className="mt-2.5 text-[13px] text-slate-700 font-medium">{phoneMsg}</p>}
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Your phones</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10">
                      <th className="py-2.5 pr-3 font-semibold">Name</th>
                      <th className="py-2.5 pr-3 font-semibold">Device key</th>
                      <th className="py-2.5 pr-3 font-semibold">Last seen</th>
                      <th className="py-2.5 pr-3 font-semibold">Status</th>
                      <th className="py-2.5 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {devices.map((d) => (
                      <tr key={d.id} className="border-b border-slate-900/6 hover:bg-white/30">
                        <td className="py-2.5 pr-3 font-semibold">{d.name}</td>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <code className="font-mono text-[12px] bg-white/60 border border-slate-900/8 px-2 py-0.5 rounded-md break-all">
                              {d.device_key}
                            </code>
                            <CopyButton value={d.device_key} label="device key" />
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{formatDate(d.last_seen_at)}</td>
                        <td className="py-2.5 pr-3 font-semibold whitespace-nowrap">
                          <span className={d.revoked_at ? 'text-red-700' : 'text-emerald-700'}>
                            {d.revoked_at ? 'Revoked' : 'Active'}
                          </span>
                        </td>
                        <td className="py-2.5 whitespace-nowrap">
                          {d.revoked_at ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleRevokePhone(d.id)}
                              className="glass-btn px-3 py-1 rounded-lg text-[12px] font-semibold text-slate-800 cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {devices.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-slate-500 text-center">No phones added yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'sms' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[24px] font-bold tracking-tight leading-tight">SMS Log</h1>
                <p className="text-[13.5px] text-slate-600 mt-0.5">Incoming messages forwarded from your phones.</p>
              </div>
              <button
                type="button"
                onClick={() => loadOverview()}
                className="glass-btn inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {([
                    { id: 'all', label: 'All' },
                    { id: 'parsed', label: 'Parsed' },
                    { id: 'unparsed', label: 'Not understood' },
                    { id: 'used', label: 'Used' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSmsFilter(f.id)}
                      className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer ${
                        smsFilter === f.id ? 'bg-slate-900 text-white' : 'glass-btn text-slate-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={smsSearch}
                  onChange={(e) => setSmsSearch(e.target.value)}
                  placeholder="Search sender, txn ID, text…"
                  className="w-full sm:w-[260px] min-h-[36px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13px] focus:outline-none focus:bg-white/85"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse">
                  <thead>
                    <tr className="text-left text-[11.5px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10">
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Received</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Phone</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Sender</th>
                      <th className="py-2.5 pr-3 font-semibold whitespace-nowrap">Parsed</th>
                      <th className="py-2.5 font-semibold">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSms.map((s) => (
                      <tr key={s.id} className="border-b border-slate-900/6 hover:bg-white/30 align-top">
                        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{formatDate(s.received_at)}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{s.device_name}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">{s.sender || '—'}</td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {s.parsed ? (
                            <div>
                              <span className="font-semibold capitalize">{s.provider}</span> · <span className="tabular-nums">{s.amount}</span>
                              <div className="font-mono text-[12px] text-slate-700">{s.txn_id}</div>
                              {s.claimed_payment_id && <span className="text-emerald-700 text-[11.5px] font-semibold">Used</span>}
                            </div>
                          ) : (
                            <span className="text-red-700 font-semibold text-[12px]">Not understood</span>
                          )}
                        </td>
                        <td className="py-2.5 text-[12.5px] text-slate-700 max-w-[360px] break-words">{s.body}</td>
                      </tr>
                    ))}
                    {filteredSms.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-slate-500 text-center">No SMS messages yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}

        {tab === 'connect' && (
          <>
            <div>
              <h1 className="text-[24px] font-bold tracking-tight leading-tight">Connect &amp; Settings</h1>
              <p className="text-[13.5px] text-slate-600 mt-0.5">
                Update your Telebirr/CBE payment details, copy API keys, or change your password.
              </p>
            </div>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Telebirr, CBE &amp; webhook details</h2>
              <form onSubmit={handleSaveSettings} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="s-name" className="block text-[12px] font-semibold text-slate-600 mb-1">Business Name</label>
                    <input id="s-name" value={sName} onChange={(e) => setSName(e.target.value)} required className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                  <div>
                    <label htmlFor="s-wh" className="block text-[12px] font-semibold text-slate-600 mb-1">Webhook URL (optional)</label>
                    <input id="s-wh" value={sWebhook} onChange={(e) => setSWebhook(e.target.value)} placeholder="https://yoursite.com/api/payverify-webhook" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                  <div>
                    <label htmlFor="s-tn" className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr User Name</label>
                    <input id="s-tn" value={sTName} onChange={(e) => setSTName(e.target.value)} placeholder="Full name shown on Telebirr" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                  <div>
                    <label htmlFor="s-tp" className="block text-[12px] font-semibold text-slate-600 mb-1">Telebirr Phone Number</label>
                    <input id="s-tp" value={sTPhone} onChange={(e) => setSTPhone(e.target.value)} placeholder="0911223344" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                  <div>
                    <label htmlFor="s-cn" className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Account Name (optional)</label>
                    <input id="s-cn" value={sCName} onChange={(e) => setSCName(e.target.value)} placeholder="Account holder name" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                  <div>
                    <label htmlFor="s-ca" className="block text-[12px] font-semibold text-slate-600 mb-1">CBE Account Number (optional)</label>
                    <input id="s-ca" value={sCAcc} onChange={(e) => setSCAcc(e.target.value)} placeholder="1000123456789" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                  </div>
                </div>
                <div>
                  <label htmlFor="s-inst" className="block text-[12px] font-semibold text-slate-600 mb-1">Extra payment instructions (optional)</label>
                  <textarea id="s-inst" rows={2} value={sInst} onChange={(e) => setSInst(e.target.value)} placeholder="Auto-filled from your Telebirr & CBE details if left empty" className="w-full px-3 py-2 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" disabled={sSaving} className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer">
                    {sSaving ? 'Saving…' : 'Save details'}
                  </button>
                  {sMsg && (
                    <span className={`text-[13px] font-medium ${sMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                      {sMsg.text}
                    </span>
                  )}
                </div>
              </form>
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6 space-y-4">
              <h2 className="text-[16px] font-bold tracking-tight">Website &amp; App API Credentials</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Server URL</div>
                  <div className="flex items-center justify-between gap-2">
                    <code className="font-mono text-[12.5px] break-all">{origin}</code>
                    <CopyButton value={origin} label="server URL" />
                  </div>
                </div>
                <div className="glass-inset rounded-xl p-3.5">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Login Username</div>
                  <div className="font-mono text-[13px] font-medium text-slate-800">{merchant.username || '—'}</div>
                </div>
                <div className="glass-inset rounded-xl p-3.5 md:col-span-2">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">API Key (Bearer)</div>
                  <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                    <code className="font-mono text-[12px] break-all">{merchant.api_key}</code>
                    <CopyButton value={merchant.api_key} label="API key" />
                  </div>
                </div>
                <div className="glass-inset rounded-xl p-3.5 md:col-span-2">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">Webhook Signing Secret</div>
                  <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                    <code className="font-mono text-[12px] break-all">{merchant.webhook_secret}</code>
                    <CopyButton value={merchant.webhook_secret} label="webhook secret" />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={connBusy} onClick={handleTestWebhook} className="min-h-[38px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[12.5px] font-semibold cursor-pointer">
                  Send Test Webhook
                </button>
                <button type="button" disabled={connBusy} onClick={() => handleRotate('api_key')} className="glass-btn min-h-[38px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 cursor-pointer">
                  Rotate API Key
                </button>
                <button type="button" disabled={connBusy} onClick={() => handleRotate('webhook_secret')} className="glass-btn min-h-[38px] px-3.5 rounded-xl text-[12.5px] font-semibold text-slate-800 cursor-pointer">
                  Rotate Webhook Secret
                </button>
              </div>
              {connMsg && (
                <div className={`text-[13px] font-medium ${connMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {connMsg.text}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[12.5px] font-semibold text-slate-600">Integration example (JavaScript)</span>
                  <CopyButton value={apiSnippet} label="integration snippet" />
                </div>
                <pre className="p-3.5 rounded-xl bg-white/60 border border-slate-900/10 text-[12px] font-mono overflow-x-auto whitespace-pre-wrap break-all">
                  <code>{apiSnippet}</code>
                </pre>
              </div>

              {webhooks.length > 0 && (
                <div>
                  <h3 className="text-[14px] font-semibold mb-2">Recent webhook deliveries</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12.5px] border-collapse">
                      <thead>
                        <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-900/10">
                          <th className="py-2 pr-3 font-semibold">Time</th>
                          <th className="py-2 pr-3 font-semibold">Event</th>
                          <th className="py-2 pr-3 font-semibold">Result</th>
                          <th className="py-2 font-semibold">URL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {webhooks.slice(0, 10).map((w) => (
                          <tr key={w.id} className="border-b border-slate-900/6">
                            <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{formatDate(w.created_at)}</td>
                            <td className="py-2 pr-3 font-mono">{w.event}</td>
                            <td className="py-2 pr-3 font-semibold whitespace-nowrap">
                              <span className={w.ok ? 'text-emerald-700' : 'text-red-700'}>
                                {w.ok ? `OK (${w.status_code})` : `Failed (${w.error || w.status_code || 'err'})`}
                              </span>
                            </td>
                            <td className="py-2 break-all text-slate-600">{w.url}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>

            <section className="glass-surface rounded-[18px] p-5 sm:p-6">
              <h2 className="text-[16px] font-bold tracking-tight mb-3">Change password</h2>
              <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label htmlFor="pw-cur" className="block text-[12px] font-semibold text-slate-600 mb-1">Current password</label>
                  <input id="pw-cur" type="password" autoComplete="current-password" required value={curPass} onChange={(e) => setCurPass(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                </div>
                <div>
                  <label htmlFor="pw-new" className="block text-[12px] font-semibold text-slate-600 mb-1">New password</label>
                  <input id="pw-new" type="password" autoComplete="new-password" required minLength={6} value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="Min 6 characters" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                </div>
                <div>
                  <label htmlFor="pw-new2" className="block text-[12px] font-semibold text-slate-600 mb-1">Confirm new password</label>
                  <input id="pw-new2" type="password" autoComplete="new-password" required minLength={6} value={newPass2} onChange={(e) => setNewPass2(e.target.value)} placeholder="Repeat password" className="w-full min-h-[40px] px-3 rounded-xl bg-white/60 border border-slate-900/10 text-[13.5px] focus:outline-none focus:bg-white/85" />
                </div>
                <div className="sm:col-span-3 flex flex-wrap items-center gap-3 mt-1">
                  <button type="submit" disabled={pwBusy} className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer">
                    {pwBusy ? 'Updating…' : 'Update password'}
                  </button>
                  {pwMsg && (
                    <span className={`text-[13px] font-medium ${pwMsg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                      {pwMsg.text}
                    </span>
                  )}
                </div>
              </form>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

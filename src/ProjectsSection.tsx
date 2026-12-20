import React, { useState } from 'react';
import {
  Plus,
  Copy,
  Check,
  X,
  Lock,
  ShieldCheck,
  KeyRound,
  Smartphone,
  Webhook,
  RotateCw,
  FolderKanban,
  Terminal,
  FlaskConical,
  ExternalLink,
} from 'lucide-react';

export interface ProjectItem {
  id: string;
  merchant_id: string;
  merchant_name?: string;
  name: string;
  environment: 'test' | 'live' | string;
  status: 'pending' | 'active' | 'suspended' | string;
  public_key: string;
  secret_key_prefix: string;
  webhook_url: string | null;
  webhook_secret: string;
  return_url: string | null;
  telebirr_name: string | null;
  telebirr_phone: string | null;
  cbe_name: string | null;
  cbe_account: string | null;
  pairing_code: string;
  allowed_device_ids: string | null;
  allowed_device_ids_list?: string[];
  created_by: string | null;
  approved_by: string | null;
  approved_at: number | null;
  devices_count?: number;
  created_at: number;
}

export interface MerchantOption {
  id: string;
  name: string;
  telebirr_name?: string | null;
  telebirr_phone?: string | null;
}

interface RevealedKey {
  projectName: string;
  publicKey: string;
  secretKey: string;
  webhookSecret: string;
}

interface ProjectsSectionProps {
  mode: 'admin' | 'merchant';
  projects: ProjectItem[];
  merchants?: MerchantOption[];
  defaultTelebirrName?: string | null;
  defaultTelebirrPhone?: string | null;
  apiCall: (path: string, body?: unknown, method?: string) => Promise<any>;
  onRefresh: () => Promise<void>;
}

function CopyTextBtn({
  value,
  label,
  text = 'Copy',
  variant = 'glass',
  className = '',
}: {
  value: string;
  label: string;
  text?: string;
  variant?: 'glass' | 'dark' | 'inline';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  if (variant === 'inline') {
    return (
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ${label}`}
        className={`inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer transition ${className}`}
      >
        {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5 opacity-75" />}
        {text && <span>{copied ? 'Copied' : text}</span>}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={`Copy ${label}`}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition active:scale-95 ${
        variant === 'dark'
          ? 'bg-slate-900 hover:bg-slate-800 text-white'
          : 'glass-btn text-slate-800'
      } ${className}`}
    >
      {copied ? <Check className={`w-3.5 h-3.5 ${variant === 'dark' ? 'text-emerald-400' : 'text-emerald-700'}`} /> : <Copy className="w-3.5 h-3.5 opacity-80" />}
      <span>{copied ? 'Copied' : text}</span>
    </button>
  );
}

function buildEnvBlock(origin: string, publicKey: string, secretKey: string, webhookSecret: string) {
  return [
    `PAYVERIFY_API_BASE=${origin}/api/v1`,
    `PAYVERIFY_PUBLIC_KEY=${publicKey}`,
    `PAYVERIFY_SECRET_KEY=${secretKey}`,
    `PAYVERIFY_WEBHOOK_SECRET=${webhookSecret}`,
  ].join('\n');
}

type LangId = 'curl' | 'node' | 'python' | 'php' | 'flutter';

interface CheckResult {
  ok: boolean;
  api_base: string;
  environment: string;
  status: string;
  active_devices: number;
  webhook_url: string | null;
  return_url: string | null;
  checks: {
    project_active: boolean;
    receiver_configured: boolean;
    webhook_configured: boolean;
    return_url_configured: boolean;
    android_phone_paired: boolean;
  };
}

function buildSnippet(lang: LangId, origin: string, p: ProjectItem) {
  const apiBase = `${origin}/api/v1`;
  const retUrl = p.return_url || 'https://yoursite.com/orders/done';
  if (lang === 'curl') {
    return `# 1. Test connection with your Secret Key
curl ${apiBase}/ping \\
  -H "Authorization: Bearer $PAYVERIFY_SECRET_KEY"

# 2. Create a checkout payment (safe to retry with Idempotency-Key)
curl -X POST ${apiBase}/payments \\
  -H "Authorization: Bearer $PAYVERIFY_SECRET_KEY" \\
  -H "Idempotency-Key: order-1042" \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 250,
    "reference": "order-1042",
    "provider": "telebirr",
    "return_url": "${retUrl}"
  }'

# 3. Frontend-safe config check (uses Public Key, CORS enabled)
curl ${apiBase}/public/config \\
  -H "X-Public-Key: ${p.public_key}"`;
  }
  if (lang === 'node') {
    return `import crypto from 'node:crypto';

const API_BASE = process.env.PAYVERIFY_API_BASE || '${apiBase}';
const SECRET_KEY = process.env.PAYVERIFY_SECRET_KEY;
const WEBHOOK_SECRET = process.env.PAYVERIFY_WEBHOOK_SECRET;

// 1. Create a checkout link on your backend
const res = await fetch(\`\${API_BASE}/payments\`, {
  method: 'POST',
  headers: {
    'Authorization': \`Bearer \${SECRET_KEY}\`,
    'Idempotency-Key': 'order-1042',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    amount: 250,
    reference: 'order-1042',
    provider: 'telebirr',
    return_url: '${retUrl}',
  }),
});
const payment = await res.json();
// Redirect customer to: payment.checkout_url

// 2. Verify incoming webhook signature (Express raw body)
export function verifyWebhook(rawBody, signatureHeader) {
  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  return signatureHeader === expected;
}`;
  }
  if (lang === 'python') {
    return `import os, hmac, hashlib, requests

API_BASE = os.environ.get("PAYVERIFY_API_BASE", "${apiBase}")
SECRET_KEY = os.environ["PAYVERIFY_SECRET_KEY"]
WEBHOOK_SECRET = os.environ["PAYVERIFY_WEBHOOK_SECRET"]

# 1. Create a payment checkout link
r = requests.post(
    f"{API_BASE}/payments",
    headers={
        "Authorization": f"Bearer {SECRET_KEY}",
        "Idempotency-Key": "order-1042",
    },
    json={
        "amount": 250,
        "reference": "order-1042",
        "provider": "telebirr",
        "return_url": "${retUrl}",
    },
    timeout=15,
)
payment = r.json()
print("Checkout URL:", payment["checkout_url"])

# 2. Verify webhook X-Signature header against raw request bytes
def verify_webhook(raw_body: bytes, sig_header: str) -> bool:
    expected = hmac.new(WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig_header or "")`;
  }
  if (lang === 'php') {
    return `<?php
$apiBase = getenv('PAYVERIFY_API_BASE') ?: '${apiBase}';
$secretKey = getenv('PAYVERIFY_SECRET_KEY');
$webhookSecret = getenv('PAYVERIFY_WEBHOOK_SECRET');

// 1. Create a checkout link
$ch = curl_init("$apiBase/payments");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer $secretKey",
    "Idempotency-Key: order-1042",
    "Content-Type: application/json",
  ],
  CURLOPT_POSTFIELDS => json_encode([
    'amount' => 250,
    'reference' => 'order-1042',
    'provider' => 'telebirr',
    'return_url' => '${retUrl}',
  ]),
]);
$payment = json_decode(curl_exec($ch), true);
curl_close($ch);

// 2. Verify webhook signature
$rawBody = file_get_contents('php://input');
$expected = hash_hmac('sha256', $rawBody, $webhookSecret);
$valid = hash_equals($expected, $_SERVER['HTTP_X_SIGNATURE'] ?? '');`;
  }
  return `// Flutter / Dart (safe client-side calls only — keep Secret Key on your backend!)
import 'dart:convert';
import 'package:http/http.dart' as http;

const apiBase = '${apiBase}';
const publicKey = '${p.public_key}';

// 1. Read Telebirr/CBE receiver details using Public Key
Future<Map<String, dynamic>> loadConfig() async {
  final res = await http.get(
    Uri.parse('\$apiBase/public/config'),
    headers: {'X-Public-Key': publicKey},
  );
  return jsonDecode(res.body);
}

// 2. Poll payment status after opening checkout_url
Future<String> checkStatus(String paymentId) async {
  final res = await http.get(Uri.parse('\$apiBase/public/payments/\$paymentId/status'));
  final data = jsonDecode(res.body);
  return data['status']; // 'pending' | 'confirmed' | 'expired'
}`;
}

function truncateMiddle(value: string, head = 22, tail = 6) {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export default function ProjectsSection({
  mode,
  projects,
  merchants = [],
  defaultTelebirrName,
  defaultTelebirrPhone,
  apiCall,
  onRefresh,
}: ProjectsSectionProps) {
  const origin = window.location.origin;
  const isAdmin = mode === 'admin';
  const basePath = isAdmin ? 'projects' : '/api/portal/projects';

  // One-time secret key reveal banner
  const [revealed, setRevealed] = useState<RevealedKey | null>(null);
  const [actionMsgs, setActionMsgs] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create modal state
  const [showCreate, setShowCreate] = useState(false);
  const [cName, setCName] = useState('');
  const [cEnv, setCEnv] = useState<'test' | 'live'>('live');
  const [cTPhone, setCTPhone] = useState('');
  const [cTName, setCTName] = useState('');
  const [cWebhook, setCWebhook] = useState('');
  const [cReturn, setCReturn] = useState('');
  const [cDevices, setCDevices] = useState('');
  const [cErr, setCErr] = useState('');
  const [cBusy, setCBusy] = useState(false);

  // Edit modal state (URL / Settings or Devices focus)
  const [editing, setEditing] = useState<{ project: ProjectItem; focus: 'url' | 'devices' } | null>(null);
  const [eName, setEName] = useState('');
  const [eWebhook, setEWebhook] = useState('');
  const [eReturn, setEReturn] = useState('');
  const [eTPhone, setETPhone] = useState('');
  const [eTName, setETName] = useState('');
  const [eDevices, setEDevices] = useState('');
  const [eErr, setEErr] = useState('');
  const [eBusy, setEBusy] = useState(false);

  // API Guide & Test modal state
  const [guideProj, setGuideProj] = useState<ProjectItem | null>(null);
  const [guideLang, setGuideLang] = useState<LangId>('curl');
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [checkErr, setCheckErr] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<{ ok: boolean; text: string; checkoutUrl?: string } | null>(null);

  const openGuideModal = (project: ProjectItem) => {
    setGuideProj(project);
    setGuideLang('curl');
    setCheckResult(null);
    setCheckErr('');
    setSimResult(null);
  };

  const runHealthCheck = async (project: ProjectItem) => {
    setCheckBusy(true);
    setCheckErr('');
    try {
      const res = await apiCall(`${basePath}/${encodeURIComponent(project.id)}/check`, {}, 'POST');
      setCheckResult(res as CheckResult);
    } catch (err) {
      setCheckErr((err as Error).message);
    } finally {
      setCheckBusy(false);
    }
  };

  const runSimulatePayment = async (project: ProjectItem) => {
    setSimBusy(true);
    setSimResult(null);
    try {
      const res = await apiCall(`${basePath}/${encodeURIComponent(project.id)}/simulate-payment`, { amount: 100 }, 'POST');
      const wh = res.webhook;
      const whText = wh
        ? (wh.ok ? ` Webhook delivered (HTTP ${wh.status}).` : ` Webhook failed (${wh.error || 'error'}).`)
        : ' No webhook URL configured.';
      setSimResult({
        ok: true,
        text: `Test payment ${res.payment.id} confirmed (${res.payment.txn_id}).${whText}`,
        checkoutUrl: res.payment.checkout_url,
      });
    } catch (err) {
      setSimResult({ ok: false, text: (err as Error).message });
    } finally {
      setSimBusy(false);
    }
  };

  const openCreateModal = () => {
    setCErr('');
    setCName('');
    setCEnv('live');
    setCWebhook('');
    setCReturn('');
    setCDevices('');
    if (isAdmin) {
      setCTPhone('');
      setCTName('');
    } else {
      setCTPhone(defaultTelebirrPhone || '');
      setCTName(defaultTelebirrName || '');
    }
    setShowCreate(true);
  };

  const openEditModal = (project: ProjectItem, focus: 'url' | 'devices') => {
    setEErr('');
    setEName(project.name || '');
    setEWebhook(project.webhook_url || '');
    setEReturn(project.return_url || '');
    setETPhone(project.telebirr_phone || '');
    setETName(project.telebirr_name || '');
    setEDevices(project.allowed_device_ids || '');
    setEditing({ project, focus });
  };

  const setProjectMsg = (id: string, ok: boolean, text: string) => {
    setActionMsgs((prev) => ({ ...prev, [id]: { ok, text } }));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCErr('');
    setCBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: cName.trim(),
        environment: cEnv,
        telebirr_phone: cTPhone.trim() || undefined,
        telebirr_name: cTName.trim() || undefined,
        webhook_url: cWebhook.trim() || undefined,
        return_url: cReturn.trim() || undefined,
        allowed_device_ids: cDevices.trim() || undefined,
      };
      const res = await apiCall(basePath, payload, 'POST');
      const created: ProjectItem = res.project;
      if (res.secret_key) {
        setRevealed({
          projectName: created.name,
          publicKey: created.public_key,
          secretKey: res.secret_key,
          webhookSecret: created.webhook_secret,
        });
      }
      setShowCreate(false);
      await onRefresh();
    } catch (err) {
      setCErr((err as Error).message);
    } finally {
      setCBusy(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEErr('');
    setEBusy(true);
    try {
      await apiCall(
        `${basePath}/${encodeURIComponent(editing.project.id)}`,
        {
          name: eName.trim(),
          webhook_url: eWebhook.trim(),
          return_url: eReturn.trim(),
          telebirr_phone: eTPhone.trim(),
          telebirr_name: eTName.trim(),
          allowed_device_ids: eDevices.trim(),
        },
        'PATCH',
      );
      setProjectMsg(editing.project.id, true, 'Project settings updated.');
      setEditing(null);
      await onRefresh();
    } catch (err) {
      setEErr((err as Error).message);
    } finally {
      setEBusy(false);
    }
  };

  const handleAdminAction = async (
    project: ProjectItem,
    action: 'approve' | 'suspend' | 'rotate_secret' | 'rotate_webhook' | 'rotate_pairing',
  ) => {
    setBusyId(project.id);
    try {
      if (action === 'approve') {
        await apiCall(`projects/${encodeURIComponent(project.id)}/approve`, {}, 'POST');
        setProjectMsg(project.id, true, 'Project approved and activated.');
      } else if (action === 'suspend') {
        await apiCall(`projects/${encodeURIComponent(project.id)}/suspend`, {}, 'POST');
        setProjectMsg(project.id, true, 'Project suspended. API keys and paired devices are blocked.');
      } else if (action === 'rotate_secret') {
        const res = await apiCall(
          `projects/${encodeURIComponent(project.id)}/rotate-keys`,
          { target: 'secret_key' },
          'POST',
        );
        if (res.secret_key) {
          setRevealed({
            projectName: res.project.name,
            publicKey: res.project.public_key,
            secretKey: res.secret_key,
            webhookSecret: res.project.webhook_secret,
          });
        }
        setProjectMsg(project.id, true, 'Secret key rotated. Save the new key above.');
      } else if (action === 'rotate_webhook') {
        await apiCall(
          `projects/${encodeURIComponent(project.id)}/rotate-keys`,
          { target: 'webhook_secret' },
          'POST',
        );
        setProjectMsg(project.id, true, 'Webhook signing secret rotated.');
      } else if (action === 'rotate_pairing') {
        await apiCall(
          `projects/${encodeURIComponent(project.id)}/rotate-keys`,
          { target: 'pairing_code' },
          'POST',
        );
        setProjectMsg(project.id, true, 'New Android pairing code generated.');
      }
      await onRefresh();
    } catch (err) {
      setProjectMsg(project.id, false, (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleTestWebhook = async (project: ProjectItem) => {
    setBusyId(project.id);
    try {
      const r = await apiCall(`${basePath}/${encodeURIComponent(project.id)}/test-webhook`, {}, 'POST');
      setProjectMsg(
        project.id,
        Boolean(r.ok),
        r.ok
          ? `Webhook delivered (HTTP ${r.status}) to ${r.webhook_url}`
          : `Webhook failed: ${r.error || 'unknown error'}`,
      );
    } catch (err) {
      setProjectMsg(project.id, false, (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[24px] sm:text-[26px] font-bold tracking-tight leading-tight">
            Projects &amp; API Keys
          </h1>
          <p className="text-[13.5px] text-slate-600 mt-0.5">
            Isolate websites, mobile apps, and stores with independent Telebirr numbers and API credentials.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold whitespace-nowrap shrink-0 shadow-sm transition active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Project</span>
        </button>
      </div>

      {revealed && (
        <section
          role="region"
          aria-label="New secret API key"
          className="glass-surface rounded-[18px] p-5 shadow-[inset_0_2px_0_rgba(16,185,129,0.58),0_12px_30px_-14px_rgba(5,150,105,0.22)] space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-slate-900">
                Save your Secret API Key now · {revealed.projectName}
              </h2>
              <p className="text-[12.5px] text-slate-600 mt-0.5">
                For security, PayVerify stores only a SHA-256 hash and masked prefix. You will not be able to view the full secret key again after closing this notice.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRevealed(null)}
              className="text-[12.5px] font-semibold text-emerald-700 hover:text-emerald-900 whitespace-nowrap cursor-pointer px-2 py-1"
            >
              I saved it
            </button>
          </div>

          <div className="glass-inset rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <code className="font-mono text-[12.5px] font-medium text-slate-900 break-all">
              {revealed.secretKey}
            </code>
            <div className="flex items-center gap-2 shrink-0">
              <CopyTextBtn value={revealed.secretKey} label="secret API key" text="Copy Key" variant="dark" />
              <CopyTextBtn
                value={buildEnvBlock(origin, revealed.publicKey, revealed.secretKey, revealed.webhookSecret)}
                label=".env block"
                text="Copy .env Block"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="glass-inset rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-0.5">PAYVERIFY_API_BASE</div>
                <code className="font-mono text-[12px] text-slate-900 break-all">{origin}/api/v1</code>
              </div>
              <CopyTextBtn value={`${origin}/api/v1`} label="API base URL" text="Copy" variant="inline" />
            </div>
            <div className="glass-inset rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-0.5">PAYVERIFY_WEBHOOK_SECRET</div>
                <code className="font-mono text-[12px] text-slate-900 break-all">{revealed.webhookSecret}</code>
              </div>
              <CopyTextBtn value={revealed.webhookSecret} label="webhook secret" text="Copy" variant="inline" />
            </div>
          </div>
        </section>
      )}

      {projects.length === 0 ? (
        <section className="glass-surface rounded-[18px] px-6 py-12 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900/6 border border-white/80 flex items-center justify-center mx-auto text-slate-700">
            <FolderKanban className="w-5 h-5" />
          </div>
          <h2 className="text-[17px] font-bold tracking-tight text-slate-900">
            No integration projects yet
          </h2>
          <p className="text-[13.5px] text-slate-600 max-w-[460px] mx-auto">
            Create your first project to generate scoped API keys, a webhook secret, return URL defaults, and an Android pairing code.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Project</span>
            </button>
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          {projects.map((p) => {
            const isActive = p.status === 'active';
            const isPending = p.status === 'pending';
            const statusText = isActive
              ? 'Active'
              : isPending
                ? 'Pending Master Approval'
                : 'Suspended';
            const statusColor = isActive
              ? 'text-emerald-700'
              : isPending
                ? 'text-amber-700'
                : 'text-red-700';
            const envLabel = p.environment === 'test' ? 'Test Sandbox' : 'Live Production';
            const deviceIds = p.allowed_device_ids_list || (p.allowed_device_ids ? p.allowed_device_ids.split(',').map((s) => s.trim()).filter(Boolean) : []);
            const msg = actionMsgs[p.id];
            const isBusy = busyId === p.id;
            const maskedEnv = buildEnvBlock(origin, p.public_key, p.secret_key_prefix, p.webhook_secret);

            return (
              <article
                key={p.id}
                className={`glass-surface rounded-[18px] p-5 sm:p-6 space-y-4 ${
                  isActive
                    ? 'shadow-[inset_0_2px_0_rgba(16,185,129,0.48),0_12px_30px_-16px_rgba(5,150,105,0.22)]'
                    : isPending
                      ? 'shadow-[inset_0_2px_0_rgba(245,158,11,0.52),0_12px_30px_-16px_rgba(217,119,6,0.16)]'
                      : ''
                }`}
              >
                {/* Header row */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] font-medium text-slate-600">
                      <span>{envLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600">{p.id}</span>
                      {isAdmin && p.merchant_name && p.merchant_name.toLowerCase() !== p.name.toLowerCase() && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-600">{p.merchant_name}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-[19px] font-bold tracking-tight text-slate-900 mt-1">
                      {p.name}
                    </h2>
                    <p className="text-[12.5px] text-slate-600 mt-0.5">
                      Created by {p.created_by || 'account'}
                      {p.approved_by ? ` · Approved by ${p.approved_by}` : ''}
                      {typeof p.devices_count === 'number' && p.devices_count > 0
                        ? ` · ${p.devices_count} paired phone${p.devices_count === 1 ? '' : 's'}`
                        : ''}
                    </p>
                  </div>

                  {!isAdmin ? (
                    <div className="glass-inset inline-flex items-center gap-2 px-3 py-2 rounded-xl text-[12px] font-semibold text-slate-700">
                      <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Master Admin approval required to activate or rotate keys</span>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {!isActive && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAdminAction(p, 'approve')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-semibold whitespace-nowrap cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{isPending ? 'Approve' : 'Reactivate'}</span>
                        </button>
                      )}
                      {isActive && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAdminAction(p, 'suspend')}
                          className="glass-btn px-3 py-1.5 rounded-lg text-[12px] font-semibold text-red-700 whitespace-nowrap cursor-pointer"
                        >
                          Suspend
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAdminAction(p, 'rotate_secret')}
                        className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 opacity-75" />
                        <span>Rotate Secret</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAdminAction(p, 'rotate_pairing')}
                        className="glass-btn inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        <RotateCw className="w-3 h-3 opacity-75" />
                        <span>New Pair Code</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Primary credentials grid */}
                <div className="pt-3 border-t border-slate-900/8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">Public Key</div>
                    <div className="flex items-center gap-2 min-w-0">
                      <code className="font-mono text-[12px] text-slate-900 truncate" title={p.public_key}>
                        {truncateMiddle(p.public_key, 20, 4)}
                      </code>
                      <CopyTextBtn value={p.public_key} label={`${p.name} public key`} text="" variant="inline" />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">
                      Secret Key (PAYVERIFY_SECRET_KEY)
                    </div>
                    <code className="font-mono text-[12px] text-slate-800 break-all">{p.secret_key_prefix}</code>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">Telebirr Receiver</div>
                    {p.telebirr_phone ? (
                      <div className="text-[12.5px]">
                        <div className="font-mono font-semibold text-slate-900">{p.telebirr_phone}</div>
                        <div className="text-slate-600 text-[12px] truncate">{p.telebirr_name || '—'}</div>
                      </div>
                    ) : (
                      <span className="text-[12.5px] text-slate-600 italic">Uses merchant default</span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">Android Pairing Code</div>
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-[12.5px] font-semibold text-slate-900">{p.pairing_code}</code>
                      <CopyTextBtn value={p.pairing_code} label={`${p.name} pairing code`} text="" variant="inline" />
                    </div>
                  </div>
                </div>

                {/* API Base / Webhook Secret / Webhook Endpoint */}
                <div className="pt-3 border-t border-slate-900/8 grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">
                      API Base URL (PAYVERIFY_API_BASE)
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <code className="font-mono text-[12px] text-slate-900 truncate" title={`${origin}/api/v1`}>
                        {origin}/api/v1
                      </code>
                      <CopyTextBtn value={`${origin}/api/v1`} label="API base URL" text="" variant="inline" />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">
                      Webhook Secret (PAYVERIFY_WEBHOOK_SECRET)
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <code className="font-mono text-[12px] text-slate-900 truncate" title={p.webhook_secret}>
                        {truncateMiddle(p.webhook_secret, 18, 6)}
                      </code>
                      <CopyTextBtn value={p.webhook_secret} label={`${p.name} webhook secret`} text="" variant="inline" />
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAdminAction(p, 'rotate_webhook')}
                          className="text-[11.5px] font-semibold text-slate-600 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                        >
                          Rotate
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-600">
                        <Webhook className="w-3.5 h-3.5" />
                        <span>Webhook Endpoint</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditModal(p, 'url')}
                        className="text-[11.5px] font-semibold text-emerald-700 hover:text-emerald-900 whitespace-nowrap cursor-pointer"
                      >
                        Edit URL
                      </button>
                    </div>
                    <div className="font-mono text-[12px] text-slate-800 truncate" title={p.webhook_url || ''}>
                      {p.webhook_url || <span className="font-sans text-slate-600 italic">Not set</span>}
                    </div>
                  </div>
                </div>

                {/* Return URL & Authorized Android Device IDs */}
                <div className="pt-3 border-t border-slate-900/8 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-600 mb-1">
                      Default Return URL after checkout
                    </div>
                    <div className="font-mono text-[12px] text-slate-800 truncate" title={p.return_url || ''}>
                      {p.return_url || <span className="font-sans text-slate-600 italic">Not set</span>}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-600">
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Authorized Android Device IDs</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditModal(p, 'devices')}
                        className="text-[11.5px] font-semibold text-emerald-700 hover:text-emerald-900 whitespace-nowrap cursor-pointer"
                      >
                        Edit Devices
                      </button>
                    </div>
                    {deviceIds.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        {deviceIds.map((did) => (
                          <span key={did} className="inline-flex items-center gap-1.5 font-mono text-[12px] text-slate-800">
                            <span>{did}</span>
                            <CopyTextBtn value={did} label={`device ID ${did}`} text="" variant="inline" />
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[12.5px] text-slate-600 italic">Any device allowed with pairing code</span>
                    )}
                  </div>
                </div>

                {/* Footer utility actions */}
                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openGuideModal(p)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                      <span>API Guide &amp; Test</span>
                    </button>
                    <CopyTextBtn value={maskedEnv} label={`${p.name} env template`} text="Copy .env Block" />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTestWebhook(p)}
                      className="glass-btn px-3 py-1.5 rounded-lg text-[12px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      Test Webhook
                    </button>
                  </div>
                  {msg && (
                    <span className={`text-[12.5px] font-medium ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                      {msg.text}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Integration Project Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-sm overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-proj-title"
        >
          <div className="bg-[#dce4ed]/95 backdrop-blur-2xl border border-white/80 w-full max-w-[540px] rounded-[22px] p-6 sm:p-7 space-y-4 my-auto shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="create-proj-title" className="text-[19px] font-bold tracking-tight text-slate-900">
                  Create Integration Project
                </h2>
                <p className="text-[13px] text-slate-600 mt-0.5">
                  {isAdmin
                    ? 'Projects created by Master Admin activate immediately with scoped API keys.'
                    : 'Submits project details for Master Admin approval before keys activate.'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!isAdmin && (
              <div className="rounded-xl px-4 py-3 bg-amber-50/85 border border-amber-200 text-amber-900 text-[12.5px] leading-relaxed">
                Projects created by merchants start in <strong>Pending Master Approval</strong>. API keys, payment links, and Android SMS pairing activate once the Master Admin approves the project.
              </div>
            )}

            <form onSubmit={handleCreate} className="space-y-3.5">

              <div>
                <label htmlFor="cp-name" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Project Name
                </label>
                <input
                  id="cp-name"
                  type="text"
                  required
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="e.g. Addis Coffee Shop"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                />
              </div>

              <div>
                <span className="block text-[12px] font-semibold text-slate-700 mb-1">Key Environment</span>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-900/6 border border-slate-900/8">
                  <button
                    type="button"
                    onClick={() => setCEnv('test')}
                    className={`min-h-[36px] px-2 rounded-lg text-[12px] font-semibold transition cursor-pointer ${
                      cEnv === 'test'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Test Sandbox (PV-SECK_TEST)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCEnv('live')}
                    className={`min-h-[36px] px-2 rounded-lg text-[12px] font-semibold transition cursor-pointer ${
                      cEnv === 'live'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Live Production (PV-SECK_LIVE)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cp-phone" className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Telebirr Receiver Phone
                  </label>
                  <input
                    id="cp-phone"
                    type="text"
                    value={cTPhone}
                    onChange={(e) => setCTPhone(e.target.value)}
                    placeholder="0911223344"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="cp-tname" className="block text-[12px] font-semibold text-slate-700 mb-1">
                    Telebirr Account Name
                  </label>
                  <input
                    id="cp-tname"
                    type="text"
                    value={cTName}
                    onChange={(e) => setCTName(e.target.value)}
                    placeholder="Addis Coffee PLC"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px] focus:outline-none focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cp-webhook" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Webhook URL (optional)
                </label>
                <input
                  id="cp-webhook"
                  type="url"
                  value={cWebhook}
                  onChange={(e) => setCWebhook(e.target.value)}
                  placeholder="https://yourapp.et/api/webhooks/payverify"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono focus:outline-none focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor="cp-return" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Return URL after checkout (optional)
                </label>
                <input
                  id="cp-return"
                  type="url"
                  value={cReturn}
                  onChange={(e) => setCReturn(e.target.value)}
                  placeholder="https://yourapp.et/orders/success"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono focus:outline-none focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor="cp-devices" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Allowed Android Device IDs (optional)
                </label>
                <input
                  id="cp-devices"
                  type="text"
                  value={cDevices}
                  onChange={(e) => setCDevices(e.target.value)}
                  placeholder="pv-dev-9f4a2c18, android-id-7b3e1d"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono focus:outline-none focus:bg-white"
                />
                <p className="text-[11.5px] text-slate-500 mt-1">
                  Comma-separated unique IDs (8–80 chars) from your SMS verifier app. Do not use generic phone models like Pixel or Samsung.
                </p>
              </div>

              {cErr && (
                <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-red-50/90 border border-red-200 text-red-700 text-[12.5px] font-medium">
                  {cErr}
                </div>
              )}

              <div className="pt-2 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="glass-btn min-h-[40px] px-4 rounded-xl text-[13px] font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={cBusy}
                  className="min-h-[40px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer"
                >
                  {cBusy
                    ? 'Creating…'
                    : isAdmin
                      ? 'Create & Activate Project'
                      : 'Submit for Master Approval'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Project Modal (Webhook / Return URL / Telebirr / Allowed Devices) */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-sm overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-proj-title"
        >
          <div className="bg-[#dce4ed]/95 backdrop-blur-2xl border border-white/80 w-full max-w-[500px] rounded-[22px] p-6 space-y-4 my-auto shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="edit-proj-title" className="text-[18px] font-bold tracking-tight text-slate-900">
                  {editing.focus === 'devices' ? 'Edit Authorized Device IDs' : 'Edit Project Settings'}
                </h2>
                <p className="text-[12.5px] text-slate-600 mt-0.5">{editing.project.name}</p>
              </div>
              <button
                type="button"
                aria-label="Close edit modal"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div>
                <label htmlFor="ep-name" className="block text-[12px] font-semibold text-slate-700 mb-1">Project Name</label>
                <input id="ep-name" required value={eName} onChange={(e) => setEName(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px]" />
              </div>

              {editing.focus === 'url' && (
                <>
                  <div>
                    <label htmlFor="ep-webhook" className="block text-[12px] font-semibold text-slate-700 mb-1">Webhook URL</label>
                    <input id="ep-webhook" type="url" value={eWebhook} onChange={(e) => setEWebhook(e.target.value)} placeholder="https://yourapp.et/api/webhooks/payverify" className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono" />
                  </div>
                  <div>
                    <label htmlFor="ep-return" className="block text-[12px] font-semibold text-slate-700 mb-1">Return URL after checkout</label>
                    <input id="ep-return" type="url" value={eReturn} onChange={(e) => setEReturn(e.target.value)} placeholder="https://yourapp.et/orders/success" className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ep-phone" className="block text-[12px] font-semibold text-slate-700 mb-1">Telebirr Phone</label>
                      <input id="ep-phone" value={eTPhone} onChange={(e) => setETPhone(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px]" />
                    </div>
                    <div>
                      <label htmlFor="ep-tname" className="block text-[12px] font-semibold text-slate-700 mb-1">Telebirr Name</label>
                      <input id="ep-tname" value={eTName} onChange={(e) => setETName(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13.5px]" />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label htmlFor="ep-devices" className="block text-[12px] font-semibold text-slate-700 mb-1">
                  Allowed Android Device IDs (optional)
                </label>
                <input
                  id="ep-devices"
                  type="text"
                  autoFocus={editing.focus === 'devices'}
                  value={eDevices}
                  onChange={(e) => setEDevices(e.target.value)}
                  placeholder="pv-dev-9f4a2c18, android-id-7b3e1d"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white/70 border border-slate-900/12 text-[13px] font-mono"
                />
                <p className="text-[11.5px] text-slate-500 mt-1">
                  Comma-separated unique IDs (8–80 chars). Leave blank to allow any phone with the pairing code.
                </p>
              </div>

              {eErr && (
                <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-red-50/90 border border-red-200 text-red-700 text-[12.5px] font-medium">
                  {eErr}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(null)} className="glass-btn min-h-[38px] px-4 rounded-xl text-[13px] font-semibold text-slate-700 cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={eBusy} className="min-h-[38px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[13px] font-semibold cursor-pointer">
                  {eBusy ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* API Guide & Test Modal */}
      {guideProj && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-sm overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-proj-title"
        >
          <div className="bg-[#dce4ed]/95 backdrop-blur-2xl border border-white/80 w-full max-w-[680px] rounded-[22px] p-6 space-y-5 my-auto shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="guide-proj-title" className="text-[19px] font-bold tracking-tight text-slate-900">
                  Connect {guideProj.name}
                </h2>
                <p className="text-[12.5px] text-slate-600 mt-0.5">
                  {guideProj.environment === 'test' ? 'Test Sandbox' : 'Live Production'} · Both{' '}
                  <code className="font-mono text-slate-800">/api/v1</code> and{' '}
                  <code className="font-mono text-slate-800">/api</code> work identically.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close API guide modal"
                onClick={() => setGuideProj(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Connection Health Check & Sandbox Simulator */}
            <div className="glass-inset rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[13px] font-bold text-slate-900">Connection check</div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={checkBusy}
                    onClick={() => runHealthCheck(guideProj)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[12px] font-semibold cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{checkBusy ? 'Checking…' : 'Run Check'}</span>
                  </button>
                  {guideProj.environment === 'test' && (
                    <button
                      type="button"
                      disabled={simBusy}
                      onClick={() => runSimulatePayment(guideProj)}
                      className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold text-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <FlaskConical className="w-3.5 h-3.5 text-amber-600" />
                      <span>{simBusy ? 'Simulating…' : 'Simulate Test Payment'}</span>
                    </button>
                  )}
                </div>
              </div>

              {checkErr && <div className="text-[12.5px] font-medium text-red-700">{checkErr}</div>}

              {checkResult && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px]">
                  {[
                    { ok: checkResult.checks.project_active, label: `Project status: ${checkResult.status}` },
                    { ok: checkResult.checks.receiver_configured, label: checkResult.checks.receiver_configured ? 'Telebirr / CBE receiver set' : 'Telebirr / CBE receiver not set' },
                    { ok: checkResult.checks.android_phone_paired, label: `Paired Android phones: ${checkResult.active_devices}` },
                    { ok: checkResult.checks.webhook_configured, label: checkResult.checks.webhook_configured ? 'Webhook URL set' : 'Webhook URL not set' },
                    { ok: checkResult.checks.return_url_configured, label: checkResult.checks.return_url_configured ? 'Return URL set' : 'Return URL not set' },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center gap-2 text-slate-800">
                      <span className={`font-bold ${item.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {item.ok ? '✓' : '•'}
                      </span>
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>
              )}

              {simResult && (
                <div className={`text-[12.5px] font-medium ${simResult.ok ? 'text-emerald-800' : 'text-red-700'}`}>
                  <span>{simResult.text}</span>
                  {simResult.checkoutUrl && (
                    <>
                      {' '}
                      <a
                        href={simResult.checkoutUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 underline font-semibold text-slate-900"
                      >
                        Open checkout <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Code snippets */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {([
                    { id: 'curl', label: 'cURL' },
                    { id: 'node', label: 'Node.js' },
                    { id: 'python', label: 'Python' },
                    { id: 'php', label: 'PHP' },
                    { id: 'flutter', label: 'Flutter' },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setGuideLang(t.id)}
                      className={`px-3 py-1 rounded-lg text-[12px] font-semibold transition cursor-pointer ${
                        guideLang === t.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-white/60 text-slate-700 hover:bg-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <CopyTextBtn
                  value={buildSnippet(guideLang, origin, guideProj)}
                  label={`${guideLang} snippet`}
                  text="Copy Code"
                  variant="glass"
                />
              </div>

              <pre className="p-4 rounded-2xl bg-slate-900 text-slate-100 text-[12px] font-mono leading-relaxed overflow-x-auto max-h-[300px]">
                <code>{buildSnippet(guideLang, origin, guideProj)}</code>
              </pre>
            </div>

            {/* OpenAPI spec footer */}
            <div className="pt-2 border-t border-slate-900/10 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-slate-600 font-medium">OpenAPI spec:</span>
                <code className="font-mono text-slate-900 truncate">{origin}/api/v1/openapi.json</code>
              </div>
              <div className="flex items-center gap-2">
                <CopyTextBtn value={`${origin}/api/v1/openapi.json`} label="OpenAPI URL" text="Copy URL" variant="inline" />
                <a
                  href={`${origin}/api/v1/openapi.json`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700 hover:text-emerald-900"
                >
                  Open JSON <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

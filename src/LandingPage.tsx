import React, { useState } from 'react';
import {
  ShieldCheck,
  ArrowRight,
  Copy,
  Check,
} from 'lucide-react';

interface LandingPageProps {
  onOpenLogin: () => void;
  isSignedIn?: boolean;
}

const SNIPPET = `POST /api/v1/payments
Authorization: Bearer PV-SECK_LIVE-...
Idempotency-Key: order-1042
Content-Type: application/json

{
  "amount": 250,
  "reference": "order-1042",
  "provider": "telebirr",
  "return_url": "https://yoursite.com/orders/done"
}`;

export default function LandingPage({ onOpenLogin, isSignedIn = false }: LandingPageProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="ambient-canvas min-h-screen flex flex-col text-slate-900">
      {/* Floating 3-zone top bar */}
      <div className="sticky top-3.5 z-40 px-4 pt-3.5 flex justify-center">
        <header className="glass-nav w-full max-w-[1120px] min-h-[54px] px-4 py-2 rounded-2xl flex items-center justify-between gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2 font-bold text-[15px] tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>PayVerify</span>
          </a>

          <nav
            className="hidden md:flex items-center gap-6 text-[13.5px] font-medium text-slate-700"
            aria-label="Primary navigation"
          >
            <a href="#how-it-works" className="hover:text-slate-900 hover:underline underline-offset-4 transition whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#features" className="hover:text-slate-900 hover:underline underline-offset-4 transition whitespace-nowrap shrink-0">
              Features
            </a>
            <a href="#connect" className="hover:text-slate-900 hover:underline underline-offset-4 transition whitespace-nowrap shrink-0">
              Connect
            </a>
            <a href="#security" className="hover:text-slate-900 hover:underline underline-offset-4 transition whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-semibold whitespace-nowrap shrink-0 transition active:scale-[0.98] cursor-pointer"
            >
              {isSignedIn ? 'Open Dashboard' : 'Sign in'}
            </button>
          </div>
        </header>
      </div>

      <main id="top" className="flex-1 w-full max-w-[1120px] mx-auto px-4 sm:px-6 pt-12 sm:pt-16 pb-20 space-y-20 sm:space-y-24">
        {/* 1. Hero — Split 2-column */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="text-[13px] font-medium text-slate-700 flex flex-wrap items-center gap-2">
              <span>Telebirr</span>
              <span aria-hidden="true">·</span>
              <span>CBE</span>
              <span aria-hidden="true">·</span>
              <span>SMS Verification API</span>
            </div>

            <h1
              className="font-bold tracking-tight text-slate-900 leading-[1.08]"
              style={{
                fontSize: 'clamp(2.25rem, 4.2vw, 3.6rem)',
                textWrap: 'balance',
              }}
            >
              Confirm Telebirr &amp; CBE payments automatically.
            </h1>

            <p className="text-[16px] sm:text-[17px] leading-relaxed text-slate-700 max-w-[56ch]">
              Send customers to a checkout link, forward incoming SMS alerts from your Android phone, and let your website or app verify each transaction number once.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex items-center gap-2 min-h-[46px] px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[14px] font-semibold shadow-sm transition active:scale-[0.98] whitespace-nowrap cursor-pointer"
              >
                <span>{isSignedIn ? 'Open Dashboard' : 'Sign in to Portal'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href="#how-it-works"
                className="inline-flex items-center min-h-[44px] px-2 text-[14px] font-semibold text-slate-800 hover:text-slate-950 hover:underline underline-offset-4 transition whitespace-nowrap"
              >
                See how it works
              </a>
            </div>
          </div>

          <div className="lg:col-span-5 flex">
            <div className="glass-surface w-full rounded-[22px] p-6 sm:p-7 flex flex-col justify-between gap-5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-900/10">
                <span className="text-[13px] font-bold text-slate-900">Verification flow</span>
                <span className="text-[12px] font-mono text-slate-600">ETB</span>
              </div>

              <div className="space-y-4">
                <div className="pb-4 border-b border-slate-900/8">
                  <div className="flex items-center justify-between text-[12px] text-slate-600 mb-1">
                    <span>01. Checkout created</span>
                    <span className="font-mono tabular-nums">250.00 ETB</span>
                  </div>
                  <div className="text-[14px] font-semibold text-slate-900">Order #1042 · Telebirr</div>
                  <div className="text-[12.5px] font-mono text-slate-600 mt-0.5 truncate">/pay/pay_9f4a2c18</div>
                </div>

                <div className="pb-4 border-b border-slate-900/8">
                  <div className="flex items-center justify-between text-[12px] text-slate-600 mb-1">
                    <span>02. Android SMS forwarded</span>
                    <span className="font-mono">Sender 127</span>
                  </div>
                  <div className="text-[13px] text-slate-800 leading-snug">
                    Received <span className="font-mono font-semibold tabular-nums">ETB 250.00</span> · Ref{' '}
                    <span className="font-mono font-semibold">CAB1C2D3E4</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[12px] text-slate-600 mb-1">
                    <span>03. Matched &amp; locked</span>
                    <span className="font-semibold text-emerald-800">Confirmed</span>
                  </div>
                  <div className="text-[13px] text-slate-800">
                    Signed webhook delivered to your server.
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-900/10 flex items-center justify-between text-[12px] text-slate-600">
                <span>Single-use transaction lock</span>
                <span className="font-mono">HMAC-SHA256</span>
              </div>
            </div>
          </div>
        </section>

        {/* 2. How it works — 3 clean numbered steps */}
        <section id="how-it-works" className="scroll-mt-24 space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-[24px] sm:text-[28px] font-bold tracking-tight text-slate-900">
              How it works
            </h2>
            <p className="text-[15px] text-slate-700 mt-1.5">
              Three steps from customer transfer to order confirmation.
            </p>
          </div>

          <div className="glass-surface rounded-[22px] divide-y lg:divide-y-0 lg:divide-x divide-slate-900/10 grid grid-cols-1 lg:grid-cols-3">
            <div className="p-6 sm:p-7 space-y-2.5">
              <div className="text-[13px] font-mono font-semibold text-slate-600 tabular-nums">01</div>
              <h3 className="text-[17px] font-bold tracking-tight text-slate-900">
                Create a payment link
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700">
                Generate a checkout page from the portal or your server API with the amount, order reference, and optional return URL.
              </p>
            </div>

            <div className="p-6 sm:p-7 space-y-2.5">
              <div className="text-[13px] font-mono font-semibold text-slate-600 tabular-nums">02</div>
              <h3 className="text-[17px] font-bold tracking-tight text-slate-900">
                Forward incoming SMS
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700">
                Pair your shop Android phone with a pairing code. Telebirr and CBE credit alerts are parsed automatically when they arrive.
              </p>
            </div>

            <div className="p-6 sm:p-7 space-y-2.5">
              <div className="text-[13px] font-mono font-semibold text-slate-600 tabular-nums">03</div>
              <h3 className="text-[17px] font-bold tracking-tight text-slate-900">
                Confirm once &amp; notify
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700">
                The customer enters their transaction number. PayVerify verifies the exact amount, locks the code permanently, and posts a signed webhook.
              </p>
            </div>
          </div>
        </section>

        {/* 3. What's included — Asymmetric Bento Grid */}
        <section id="features" className="scroll-mt-24 space-y-6">
          <div className="max-w-2xl">
            <h2 className="text-[24px] sm:text-[28px] font-bold tracking-tight text-slate-900">
              Built for websites, apps, and shops
            </h2>
            <p className="text-[15px] text-slate-700 mt-1.5">
              Everything needed to receive and verify local transfers without manual screenshot checks.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            <article className="glass-surface md:col-span-2 rounded-[20px] p-6 sm:p-7 space-y-2.5">
              <h3 className="text-[18px] font-bold tracking-tight text-slate-900">
                Projects &amp; scoped API keys
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700 max-w-[60ch]">
                Separate each store, website, or mobile app into its own project with Test Sandbox or Live Production keys, independent Telebirr or CBE receiver numbers, webhook endpoints, and default checkout return URLs.
              </p>
            </article>

            <article className="glass-surface rounded-[20px] p-6 sm:p-7 space-y-2.5">
              <h3 className="text-[18px] font-bold tracking-tight text-slate-900">
                Hosted checkout pages
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700">
                Share a direct payment link that shows your Telebirr name, phone number, exact amount, and transaction input field.
              </p>
            </article>

            <article className="glass-surface rounded-[20px] p-6 sm:p-7 space-y-2.5">
              <h3 className="text-[18px] font-bold tracking-tight text-slate-900">
                Admin-controlled access
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700">
                No open email sign-ups. Accounts are created by the Master Admin, and merchant projects activate only after approval.
              </p>
            </article>

            <article id="security" className="scroll-mt-24 glass-surface md:col-span-2 rounded-[20px] p-6 sm:p-7 space-y-2.5">
              <h3 className="text-[18px] font-bold tracking-tight text-slate-900">
                Strict verification &amp; device locks
              </h3>
              <p className="text-[14.5px] leading-relaxed text-slate-700 max-w-[62ch]">
                Secret API keys are stored as SHA-256 hashes and shown once on creation. Outgoing debit SMS messages are ignored, underpayments and duplicate claims are blocked atomically, and Android pairing can be restricted to authorized device IDs.
              </p>
            </article>
          </div>
        </section>

        {/* 4. Connect — Clean Developer Strip */}
        <section id="connect" className="scroll-mt-24 glass-surface rounded-[22px] p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-7 items-center">
          <div className="lg:col-span-5 space-y-4">
            <h2 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-slate-900">
              Simple HTTP integration
            </h2>
            <p className="text-[14.5px] leading-relaxed text-slate-700">
              Every project gives you four ready-to-paste environment values: API base URL, public key, secret key, and webhook signing secret.
            </p>
            <div className="space-y-1.5 text-[13.5px] font-mono text-slate-800 pt-1">
              <div>PAYVERIFY_API_BASE</div>
              <div>PAYVERIFY_PUBLIC_KEY</div>
              <div>PAYVERIFY_SECRET_KEY</div>
              <div>PAYVERIFY_WEBHOOK_SECRET</div>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={onOpenLogin}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13.5px] font-semibold transition cursor-pointer"
              >
                <span>{isSignedIn ? 'Open Dashboard' : 'Open Portal'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="glass-inset rounded-2xl p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-900/10">
                <span className="text-[12.5px] font-semibold text-slate-700">Create payment request</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="glass-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold text-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5 opacity-80" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="text-[12.5px] leading-relaxed font-mono text-slate-900 overflow-x-auto whitespace-pre">
                <code>{SNIPPET}</code>
              </pre>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-900/10">
        <div className="max-w-[1120px] mx-auto px-4 sm:px-6 py-7 flex flex-wrap items-center justify-between gap-4 text-[13px] text-slate-700">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>PayVerify SMS</span>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="#how-it-works" className="hover:text-slate-900 transition">How it works</a>
            <a href="#features" className="hover:text-slate-900 transition">Features</a>
            <a href="#connect" className="hover:text-slate-900 transition">Connect</a>
            <a href="#security" className="hover:text-slate-900 transition">Security</a>
            <button type="button" onClick={onOpenLogin} className="hover:text-slate-900 font-semibold transition cursor-pointer">
              {isSignedIn ? 'Dashboard' : 'Sign in'}
            </button>
            <a href="/admin" className="hover:text-slate-900 transition">
              Admin Key
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

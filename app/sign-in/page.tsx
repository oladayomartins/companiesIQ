import { Suspense } from "react";
import Link from "next/link";
import { SignInForm } from "@/components/marketing/SignIn";

export const metadata = { title: "Sign in or sign up · CompaniesIQ" };

// The shell renders on the server. Only SignInForm suspends — it calls
// useSearchParams(), and when that boundary wrapped the whole page the
// server-rendered HTML was empty: no landmark, no heading, and a blank screen
// until hydration for anyone on a slow connection.
export default function SignInPage() {
  return (
    <main className="auth-wrap" id="main-content" tabIndex={-1}>
      <div className="auth-card">
        <Link className="site-logo" href="/">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/ciq-mark.svg" width={26} height={26} alt="" />
          <span className="site-logo__word">
            Companies<span className="site-logo__iq">IQ</span>
          </span>
        </Link>
        <div className="auth-box">
          <h1 className="auth-title">Sign in or sign up</h1>
          <p className="auth-sub">We&apos;ll email you a code, no password.</p>
          <Suspense fallback={<div className="auth-form auth-form--pending" aria-hidden="true" />}>
            <SignInForm />
          </Suspense>
        </div>
        <p className="auth-foot">
          Free to search, no card needed. <Link href="/pricing">See plans</Link> · <Link href="/privacy">Privacy</Link>
        </p>
      </div>
    </main>
  );
}

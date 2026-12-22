# CompaniesIQ — Auth email templates

Branded HTML for the Supabase Auth emails, matching the site's brand
(page `#F6F8FB`, ink `#0B1730`, links `#2457D6`, main button `#C2410C`, logo tile `#D9531F`).
Email-client safe: table layout, inline styles, no SVG/web fonts.

## How to apply

Supabase Dashboard → **Authentication → Emails** → pick the template → paste the
HTML body and set the subject. Save. (Custom SMTP via Resend should already be
configured so these send from `noreply@companiesiq.co.uk`.)

| Template | File | Subject |
|---|---|---|
| **Magic Link** | `magic-link.html` | `Your CompaniesIQ sign-in code` |
| **Confirm signup** | `confirm-signup.html` | `Your CompaniesIQ confirmation code` |
| **Reset password** | `reset-password.html` | `Reset your CompaniesIQ password` |
| **Change email address** | `change-email.html` | `Confirm your new email · CompaniesIQ` |

**Magic Link and Confirm signup must show `{{ .Token }}` and no link.** The sign-in
page asks for a typed code, and an email scanner opening a link would use up the
same one-time code. Returning users get Magic Link; first-time users get Confirm
signup (when "Confirm email" is enabled).

Reset password and Change email address use `{{ .ConfirmationURL }}`. The app does
not trigger either today, so they only matter if those features are added.

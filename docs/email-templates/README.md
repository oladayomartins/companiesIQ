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
| **Invite user** | `invite-user.html` | `You're invited to CompaniesIQ` |
| **Reauthentication** | `reauthentication.html` | `Your CompaniesIQ security code` |
| **Reset password** | `reset-password.html` | `Reset your CompaniesIQ password` |
| **Change email address** | `change-email.html` | `Confirm your new email · CompaniesIQ` |

**Magic Link and Confirm signup must show `{{ .Token }}` and no link.** The sign-in
page asks for a typed code, and an email scanner opening a link would use up the
same one-time code. Returning users get Magic Link; first-time users get Confirm
signup (when "Confirm email" is enabled).

The app does not trigger the other four today; they are branded in case one is
sent from the Supabase dashboard or a feature is added later. Reauthentication
shows a code. Invite user links to the sign-in page, because the app does not
handle Supabase invite links. Reset password and Change email address use
`{{ .ConfirmationURL }}`. There is no page for setting a password, so a reset link
has nowhere useful to go until password sign-in is built.

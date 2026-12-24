// No remote images, account data, external links or tracking in either template.
const from = { email: 'codes@notify2.phooey.foo', name: 'Phooey Auth' }
function frame(title: string, details: string, action: string, warning: string) {
  return (
    '<!doctype html><html lang="en"><body style="margin:0;background:#f2f6fa;font:16px/1.55 system-ui,sans-serif;color:#24344a"><main style="max-width:460px;padding:36px 26px;margin:auto"><strong style="font-size:22px;letter-spacing:-1px">phooey<span style="color:#719abc">!</span> <span style="color:#315b86">auth</span></strong><h1 style="font-size:25px;margin:32px 0 8px">' +
    title +
    '</h1><p>' +
    details +
    '</p>' +
    action +
    '<p style="color:#536173;font-size:14px;margin-top:30px">' +
    warning +
    '</p></main></body></html>'
  )
}
export function verification(to: string, code: string): EmailMessageBuilder {
  if (!/^\d{6}$/.test(code)) throw Error()
  const subject = 'Verify your Phooey Auth email'
  const purpose = 'Enter this code in Phooey Auth to confirm your email address.'
  const warning =
    'This code works once and expires in 10 minutes. Never share it. If you didn’t request it, ignore this email.'
  return {
    from,
    to,
    subject,
    text: purpose + '\n\n' + code + '\n\n' + warning,
    html: frame(
      'Confirm your email',
      purpose,
      '<p style="display:inline-block;margin:8px 0;font-size:32px;letter-spacing:5px;font-weight:700;background:#fbfdff;padding:12px 20px;border-radius:12px;user-select:all">' +
        code +
        '</p>',
      warning,
    ),
  }
}
export function selection(to: string, link: string): EmailMessageBuilder {
  if (!/^https:\/\/auth2\.phooey\.foo\/sign-in\/link#[0-9a-f]{64}\.[0-9a-f]{64}$/.test(link))
    throw Error()
  const subject = 'Continue to Phooey Auth'
  const purpose =
    'Select your account to continue signing in. You’ll still need your password to open the vault.'
  const warning =
    'This link works once and expires in 15 minutes. If you didn’t request it, ignore this email.'
  return {
    from,
    to,
    subject,
    text: purpose + '\n\n' + link + '\n\n' + warning,
    html: frame(
      subject,
      purpose,
      '<p style="margin:28px 0"><a style="display:inline-block;background:#315b86;color:white;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:12px" href="' +
        link +
        '">Continue sign-in</a></p>',
      warning,
    ),
  }
}

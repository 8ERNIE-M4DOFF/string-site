// Behaviour test for safety-contact.html (no test runner in this repo). Run:
//   NODE_PATH=/Applications/string-app/node_modules node tests/safety-contact.test.js
// Each check was mutation-tested on 2026-10-11: removing the example page's
// disabled submit, or rendering the name as HTML, fails the matching check.

const { JSDOM } = require('jsdom');
const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'safety-contact.html'), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 20));
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
function load(url, responder) {
  const calls = [];
  const dom = new JSDOM(html, { url, runScripts: 'dangerously', beforeParse(w) {
    w.fetch = (u, o) => { try { calls.push({ u, body: JSON.parse(o.body) }); const [status, json] = responder(u, JSON.parse(o.body)); return Promise.resolve({ status, json: () => Promise.resolve(json) }); } catch (e) { return Promise.reject(e); } };
  }});
  return { w: dom.window, d: dom.window.document, calls };
}
const vis = (d, id) => !d.getElementById(id).classList.contains('hidden');
const TOKEN = 'A'.repeat(43);
(async () => {
  // 1. example
  let { d, w, calls } = load('https://stringdatingapp.com/safety-contact/example', () => [500, {}]);
  await tick();
  ok(vis(d, 'state-form') && vis(d, 'example-note'), 'example: form + note shown');
  ok(d.getElementById('sc-submit').disabled, 'example: submit disabled');
  ok(!d.getElementById('sc-consent').checked, 'example: checkbox unchecked');
  ok([...d.querySelectorAll('.first-name')].every(e => e.textContent === 'Alex'), 'example: placeholder name everywhere');
  ok(calls.length === 0, 'example: no API call');
  // The WHOLE approved block, not a fragment: an added sentence fails this.
  ok(d.querySelector('label[for=sc-consent]').textContent.replace(/\s+/g, ' ').trim() === 'I agree to receive text message safety alerts from String if Alex starts a safety check-in and does not confirm they are safe. String will text this number once to confirm, and alerts start only after I reply YES from this phone. Message frequency varies. Msg & data rates may apply. Reply STOP to opt out, HELP for help. Terms · Privacy Policy', 'example: exact consent block (v2)');
  ok(d.getElementById('sc-submit').textContent === 'Continue', 'example: the button reads Continue before anything is pressed');
  const labelless = [...d.getElementById('state-form').children].filter(e => !e.classList.contains('consent')).map(e => e.textContent).join(' ');
  ok(!/text you once|from your phone/i.test(labelless), 'form intro adds no unapproved sentence (only the consent block may mention the YES step)');
  ok(d.querySelector('a[href="/terms"]') && d.querySelector('a[href="/privacy"]'), 'links to /terms and /privacy');
  // 2. no / bad token
  ({ d, calls } = load('https://stringdatingapp.com/safety-contact', () => [500, {}])); await tick();
  ok(vis(d, 'state-invalid') && calls.length === 0, 'no token: invalid, no call');
  // 3. valid token flows
  let confirmReply = [422, { error: { code: 'PHONE_MISMATCH' } }];
  ({ d, w, calls } = load('https://stringdatingapp.com/safety-contact#' + TOKEN, (u) => u.endsWith('/lookup') ? [200, { data: { firstName: '<b>Sam</b>' } }] : confirmReply));
  await tick();
  ok(w.location.hash === '', 'token removed from address bar');
  ok(calls[0].body.token === TOKEN, 'token sent in POST body');
  ok(vis(d, 'state-form') && d.querySelector('.first-name').textContent === '<b>Sam</b>' && !d.querySelector('b'), 'name rendered as text, not HTML');
  const submit = () => { d.getElementById('state-form').dispatchEvent(new w.Event('submit', { cancelable: true })); };
  d.getElementById('sc-phone').value = '312 555 0148'; submit(); await tick();
  ok(calls.length === 1 && d.getElementById('form-error').textContent.includes('tick the box'), 'unchecked: blocked client-side');
  d.getElementById('sc-consent').checked = true; d.getElementById('sc-phone').value = '555'; submit(); await tick();
  ok(calls.length === 1, 'bad number: blocked client-side');
  d.getElementById('sc-phone').value = '(312) 555-0148'; submit(); await tick();
  ok(calls[1].body.phone === '+13125550148' && calls[1].body.consentTextVersion === 'v2' && calls[1].body.consent === true, 'confirm body: E.164, v2, consent');
  ok(d.getElementById('form-error').textContent.includes("doesn't match"), 'mismatch message');
  confirmReply = [409, { error: { code: 'SMS_OPTED_OUT', sendFrom: '+13125550000' } }]; submit(); await tick();
  ok(d.getElementById('form-error').textContent.includes('Text START to +13125550000'), '21610: START instruction');
  confirmReply = [200, { data: { status: 'awaiting_reply', nextStep: 'reply_yes' } }]; submit(); await tick();
  ok(vis(d, 'state-done'), 'success state');
  const done = d.getElementById('state-done').textContent.replace(/\s+/g, ' ').trim();
  ok(done === 'Check your phone We texted you. Reply YES to finish. Alerts start only after you reply YES. Reply STOP to any message from String to opt out.', 'success panel is exactly the approved words');
  ok(d.activeElement === d.getElementById('done-heading'), 'success: focus moves to the panel heading (VoiceOver reads it, then the instruction)');
  ok(d.getElementById('state-done').getAttribute('aria-live') === 'polite', 'success panel is a polite live region');
  ok(!/You're confirmed|you're confirmed|You are confirmed/.test(done), 'success state never says "confirmed" (the contact is confirmed by their YES, not by this page)');
  confirmReply = [429, { error: { code: 'REQUEST_LIMIT' } }]; d.getElementById('state-done').classList.add('hidden'); d.getElementById('state-form').classList.remove('hidden'); submit(); await tick();
  ok(d.getElementById('form-error').textContent === "We can't text this number right now. Please try again later.", 'REQUEST_LIMIT: the neutral line (no "reply YES", no "tomorrow")');
  ok(!/reply YES|tomorrow|already texted/i.test(d.getElementById('form-error').textContent), 'REQUEST_LIMIT: nothing that steers the contact or names a time');
  confirmReply = [400, { error: { code: 'CONSENT_VERSION_OUTDATED' } }]; submit(); await tick();
  ok(d.getElementById('form-error').textContent.includes('out of date'), 'CONSENT_VERSION_OUTDATED: reload message');
  // 4. network down on lookup
  const dom4 = load('https://stringdatingapp.com/safety-contact#' + TOKEN, () => { throw new Error('net'); });
  await tick();
  ok(dom4.d.getElementById('loading-text').textContent.includes("couldn't reach"), 'unreachable is its own state');
  // 5. Redis down: the rate limiter fails closed with 503. That is NOT an invalid link.
  let r5 = load('https://stringdatingapp.com/safety-contact#' + TOKEN, () => [503, { error: { code: 'RATE_LIMIT_UNAVAILABLE' } }]);
  await tick();
  ok(!vis(r5.d, 'state-invalid') && r5.d.getElementById('loading-text').textContent.includes("couldn't reach String"), 'lookup 503: "couldn\'t reach", not "invalid"');
  r5 = load('https://stringdatingapp.com/safety-contact#' + TOKEN, () => [500, {}]);
  await tick();
  ok(!vis(r5.d, 'state-invalid'), 'lookup 500: not "invalid"');
  r5 = load('https://stringdatingapp.com/safety-contact#' + TOKEN, () => [404, { error: { code: 'INVITE_INVALID' } }]);
  await tick();
  ok(vis(r5.d, 'state-invalid'), 'lookup 404 INVITE_INVALID: invalid');
  // 6. Confirm-side SMS failures each say the contact was not confirmed.
  let cr = [503, { error: { code: 'SMS_UNAVAILABLE' } }];
  const r6 = load('https://stringdatingapp.com/safety-contact#' + TOKEN, (u) => u.endsWith('/lookup') ? [200, { data: { firstName: 'Sam' } }] : cr);
  await tick();
  r6.d.getElementById('sc-consent').checked = true; r6.d.getElementById('sc-phone').value = '3125550148';
  const sub6 = () => r6.d.getElementById('state-form').dispatchEvent(new r6.w.Event('submit', { cancelable: true }));
  sub6(); await tick();
  ok(r6.d.getElementById('form-error').textContent.includes("couldn't reach String just now, so you haven't been confirmed") && !vis(r6.d, 'state-done'), 'SMS_UNAVAILABLE: "couldn\'t reach", not confirmed');
  cr = [422, { error: { code: 'SMS_UNDELIVERABLE' } }]; sub6(); await tick();
  ok(r6.d.getElementById('form-error').textContent.includes("couldn't text that number"), 'SMS_UNDELIVERABLE message');
  // Backstop: texting switched OFF answered on submit: its own line, not "couldn't reach String", never "confirmed".
  cr = [503, { error: { code: 'SMS_NOT_ENABLED' } }]; sub6(); await tick();
  ok(r6.d.getElementById('form-error').textContent === "Safety texts aren't switched on yet, so you can't confirm right now. Nothing was saved.", 'SMS_NOT_ENABLED: the off line, exactly');
  ok(!/couldn't reach/.test(r6.d.getElementById('form-error').textContent) && !vis(r6.d, 'state-done'), 'SMS_NOT_ENABLED: not the transient wording, not done');
  cr = [503, { error: { code: 'SMS_UNAVAILABLE' } }]; sub6(); await tick();
  ok(r6.d.getElementById('form-error').textContent.includes("couldn't reach String just now"), 'texting ON but faulty (SMS_UNAVAILABLE): still the transient wording');
  cr = [503, { error: { code: 'RATE_LIMIT_UNAVAILABLE' } }]; sub6(); await tick();
  ok(r6.d.getElementById('form-error').textContent.includes("couldn't reach String") && !vis(r6.d, 'state-invalid'), 'confirm 503: "couldn\'t reach", not "invalid"');
  // 7. Texting OFF is said BEFORE the form is used (the lookup's smsEnabled).
  const BANNER = "Safety texts aren't switched on yet, so you can't confirm right now.";
  const offPage = load('https://stringdatingapp.com/safety-contact#' + TOKEN, (u) => u.endsWith('/lookup') ? [200, { data: { firstName: 'Sam', smsEnabled: false } }] : [500, {}]);
  await tick();
  const od = offPage.d;
  ok(vis(od, 'state-form'), 'off: the form page still shows (the contact sees why)');
  ok(vis(od, 'sc-off-banner') && od.getElementById('sc-off-banner').textContent === BANNER, 'off: the banner, exactly');
  const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
  const banner = od.getElementById('sc-off-banner');
  ok((banner.compareDocumentPosition(od.querySelector('#state-form h1')) & FOLLOWING) !== 0 && (banner.compareDocumentPosition(od.getElementById('sc-phone')) & FOLLOWING) !== 0, 'off: the banner sits above the heading and the form fields')
  ok(od.getElementById('sc-submit').disabled === true, 'off: the submit button is disabled');
  ok(od.getElementById('sc-submit').getAttribute('aria-describedby') === 'sc-off-banner', 'off: the disabled button points at the reason (accessible state)');
  ok(od.getElementById('sc-off-banner').getAttribute('role') === 'status', 'off: the banner is announced (role=status)');
  od.getElementById('sc-consent').checked = true; od.getElementById('sc-phone').value = '3125550148';
  od.getElementById('state-form').dispatchEvent(new offPage.w.Event('submit', { cancelable: true })); await tick();
  ok(offPage.calls.length === 1, 'off: Enter in a field cannot submit (only the lookup was called)');
  for (const data of [{ firstName: 'Sam', smsEnabled: true }, { firstName: 'Sam' }]) {
    const onPage = load('https://stringdatingapp.com/safety-contact#' + TOKEN, (u) => u.endsWith('/lookup') ? [200, { data }] : [500, {}]);
    await tick();
    const label = 'smsEnabled' in data ? 'on' : 'older server (no smsEnabled)';
    ok(!vis(onPage.d, 'sc-off-banner'), label + ': no banner');
    ok(onPage.d.getElementById('sc-submit').disabled === false && !onPage.d.getElementById('sc-submit').hasAttribute('aria-describedby'), label + ': the submit is enabled and unchanged');
  }
  const exPage = load('https://stringdatingapp.com/safety-contact/example', () => [500, {}]);
  await tick();
  ok(!vis(exPage.d, 'sc-off-banner'), 'the reviewer example page never shows the banner');
  process.exit(fails ? 1 : 0);
})();

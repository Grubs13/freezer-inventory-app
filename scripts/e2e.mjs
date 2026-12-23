import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { chromium, devices } from 'playwright';

const APP = process.env.APP_URL ?? 'http://127.0.0.1:3000';
const MAIL = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324';
const SHOTS = process.env.SHOTS_DIR;
const run = Date.now().toString(36);
const owner = `owner-${run}@test.dev`;
const member = `member-${run}@test.dev`;
const stranger = `stranger-${run}@test.dev`;

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

async function latestMail(to, since, subject = /./) {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages = [] } = await res.json();
    const fresh = messages.filter((m) => new Date(m.Created).getTime() >= since && subject.test(m.Subject));
    if (fresh.length) return (await fetch(`${MAIL}/api/v1/message/${fresh[0].ID}`)).json();
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no email for ${to}`);
}

async function phone(browser, options = {}) {
  const context = await browser.newContext({ ...devices['iPhone 13'], ...options });
  return context.newPage();
}

async function acceptInviteLink(browser, email, since) {
  const mail = await latestMail(email, since);
  const link = mail.HTML.match(/href="([^"]+auth\/confirm[^"]+)"/)[1].replaceAll('&amp;', '&');
  const page = await phone(browser);
  await page.goto(link.replace(/^https?:\/\/[^/]+/, APP));
  await page.waitForURL((u) => !u.pathname.startsWith('/login') && !u.pathname.startsWith('/auth'));
  return page;
}

async function signIn(browser, email, options) {
  const page = await phone(browser, options);
  await page.goto(APP);
  await page.waitForURL(/\/login/);
  const since = Date.now() - 1000;
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send sign-in email' }).click();
  const mail = await latestMail(email, since, /sign-in code/);
  const code = mail.HTML.match(/<strong>(\d{6})<\/strong>/)[1];
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in with code' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Tap the voice button, dictate the sentence, and wait for the review. */
async function say(page, sentence) {
  await page.getByRole('button', { name: 'Add or remove by voice' }).click();
  // Keyboard dictation puts the words in the text box.
  const box = page.getByRole('dialog', { name: 'Voice input' }).getByRole('textbox', { name: 'What changed in the freezer' });
  await box.fill(sentence);
  await box.press('Enter');
  await page.getByRole('dialog', { name: 'Voice input' }).getByText(/Review changes|In this freezer/).waitFor().catch(async (e) => {
    await shot(page, 'failed-say');
    throw e;
  });
}

async function until(check, what) {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(what);
}

const sheet = (page) => page.getByRole('dialog');
const row = (page, name) => page.getByTestId('item-row').filter({ has: page.getByText(name, { exact: true }) });
const amountOf = (page, name) => row(page, name).locator('.fb-stepper__val');
const toast = (page) => page.getByRole('status').filter({ hasText: /./ }).locator('.fb-toast__text');

/** Whatever pokes past the edge of a visible list or table, or makes the page scroll sideways. */
const overflow = (page) => page.evaluate(() => {
  const out = document.documentElement.scrollWidth > innerWidth ? ['page scrolls sideways'] : [];
  for (const box of document.querySelectorAll('.fb-list, .fb-table-wrap')) {
    if (!box.offsetParent) continue;
    const edge = box.getBoundingClientRect().right;
    for (const el of box.querySelectorAll('.fb-item, .fb-stepper, td')) {
      const past = el.getBoundingClientRect().right - edge;
      if (past > 0.5) out.push(`${el.textContent.trim().slice(0, 30)}: ${Math.round(past)}px past`);
    }
  }
  return out.slice(0, 3);
});

const browser = await chromium.launch();
try {
  const ownerInvitedAt = Date.now() - 1000;
  assert.equal((await admin.auth.admin.inviteUserByEmail(owner)).error, null, 'admin can invite the first owner');

  const blocked = await phone(browser);
  await blocked.goto(`${APP}/login`);
  await blocked.getByLabel('Email').fill(`nobody-${run}@test.dev`);
  await blocked.getByRole('button', { name: 'Send sign-in email' }).click();
  await blocked.getByText('No account for this email yet').waitFor();
  await shot(blocked, '0-sign-in');
  console.log('ok  uninvited emails cannot sign in');

  const me = await acceptInviteLink(browser, owner, ownerInvitedAt);
  const { data: listed } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const ownerId = listed.users.find((u) => u.email === owner).id;
  assert.equal((await admin.from('app_admins').insert({ user_id: ownerId })).error, null, 'the first owner is made the app admin');
  await me.getByLabel('Household name').fill('Home');
  await me.getByRole('button', { name: 'Create household' }).click();
  await me.waitForURL(/\/h\/[^/]+$/);
  const home = me.url();
  await me.getByText('Your freezer’s empty.').waitFor();
  console.log('ok  owner opens the invite link and creates a household');

  await say(me, 'add two packs of ground turkey, a pack of chicken thighs, 3 frozen pizzas and 1.5 pounds of venison');
  assert.equal(await me.getByTestId('draft').count(), 4, 'four lines to review');
  await sheet(me).getByText('New item · Poultry').first().waitFor();
  await shot(me, '2-voice-review');
  await me.getByRole('button', { name: 'Save 4 changes' }).click();
  await sheet(me).waitFor({ state: 'detached' });
  assert.equal(await toast(me).textContent(), 'Saved 4 changes');
  assert.equal(await amountOf(me, 'Ground turkey').textContent(), '2');
  assert.equal(await amountOf(me, 'Frozen pizzas').textContent(), '3');
  assert.equal(await amountOf(me, 'Venison').textContent(), '1.5 lb');
  console.log('ok  one spoken sentence adds four items through listen, review and save');

  await me.getByRole('tab', { name: /^Poultry/ }).click();
  assert.equal(await me.getByTestId('item-row').count(), 2, 'poultry filter shows turkey and thighs only');
  await me.getByRole('tab', { name: /^All/ }).click();
  console.log('ok  category chips filter the list');

  await say(me, 'took out a frozen pizza and we ate a pack of ground turkey');
  await sheet(me).getByText(/^From the oldest pack \(added [A-Z][a-z]{2} \d{1,2}\) · 1 left$/).waitFor();
  await me.getByRole('button', { name: 'Save 2 changes' }).click();
  await sheet(me).waitFor({ state: 'detached' });
  assert.equal(await amountOf(me, 'Frozen pizzas').textContent(), '2');
  assert.equal(await amountOf(me, 'Ground turkey').textContent(), '1');
  console.log('ok  spoken removals lower the counts');

  await row(me, 'Chicken thighs').getByRole('button', { name: 'Remove the last one' }).click();
  await row(me, 'Chicken thighs').waitFor({ state: 'detached' });
  // The row goes as soon as the button is pressed. The toast comes once the save is done.
  await toast(me).filter({ hasText: /Removed 1 pack of Chicken thighs/ }).waitFor();
  await me.getByRole('button', { name: 'Undo' }).click();
  await row(me, 'Chicken thighs').waitFor();
  assert.equal(await amountOf(me, 'Chicken thighs').textContent(), '1');
  console.log('ok  removing the last one shows a trash icon, and Undo brings it back');

  await me.getByRole('button', { name: 'Add item' }).click();
  const add = sheet(me);
  await add.getByLabel('Name').fill('Ground turkey');
  await add.getByLabel('Unit').selectOption('pack');
  await add.getByLabel('Category').selectOption('poultry');
  await add.getByLabel('Date added').fill('2026-10-02');
  await add.getByRole('button', { name: 'Done' }).click();
  await add.getByText(/matched existing item/).waitFor();
  await me.getByRole('button', { name: 'Save 1 change' }).click();
  await add.waitFor({ state: 'detached' });
  assert.equal(await amountOf(me, 'Ground turkey').textContent(), '2');
  console.log('ok  Add item backfills an older pack of an existing item');

  await me.getByRole('link', { name: 'Open Ground turkey' }).click();
  await me.waitForURL(/\/item\//);
  const lots = me.getByTestId('lot');
  await lots.nth(1).waitFor();
  assert.equal(await lots.count(), 2, 'two packs listed');
  assert.match(await lots.first().textContent(), /Added Oct 2.*Use first/);
  await shot(me, '3-item-detail');
  await lots.nth(1).getByRole('button', { name: 'Remove the last one' }).click();
  await me.getByTestId('lot').nth(1).waitFor({ state: 'detached' });
  assert.match(await lots.first().textContent(), /Added Oct 2/, 'the older pack is the one left');
  await me.getByRole('button', { name: 'Add a pack' }).click();
  await me.getByTestId('lot').nth(1).waitFor();
  await me.getByText('Removed 1 pack').first().waitFor();
  console.log('ok  item detail lists packs oldest first, steps one pack, and shows history');

  const firstLot = me.getByTestId('lot').first();
  await firstLot.getByRole('button', { name: /Change best-by date/ }).click();
  await firstLot.getByLabel('Best-by date', { exact: true }).fill('2026-11-01');
  await firstLot.getByRole('button', { name: 'Save pack' }).click();
  await firstLot.getByText('Best by Nov 1 (set by you)').waitFor();
  await firstLot.getByText('Past best').waitFor();
  await shot(me, '3b-best-by');
  await me.goto(home);
  assert.equal(await me.locator('.fb-stat', { hasText: 'Past best' }).locator('.fb-stat__value').textContent(), '1');
  await me.getByRole('heading', { name: 'Eat next' }).waitFor();
  assert.equal(await me.getByTestId('item-row').first().getByText('Ground turkey').count(), 1, 'past-best item leads Eat next');
  await me.getByRole('link', { name: 'Open Ground turkey' }).first().click();
  await me.getByTestId('lot').first().getByRole('button', { name: /Change best-by date/ }).click();
  await me.getByRole('button', { name: 'Use the default best-by' }).click();
  await me.getByTestId('lot').first().getByText('Best by Jul 2', { exact: true }).waitFor();
  console.log('ok  a pack\'s best-by can be set by hand, moves it to Eat next, and can go back to the default');

  const editItem = async (fields) => {
    await me.getByRole('button', { name: 'Edit', exact: true }).click();
    if (fields.name) await me.getByRole('textbox', { name: 'Name', exact: true }).fill(fields.name);
    if (fields.category) await me.getByRole('combobox', { name: 'Category', exact: true }).selectOption(fields.category);
    await me.getByRole('button', { name: 'Save changes' }).click();
    await me.getByRole('heading', { name: fields.name, exact: true }).waitFor();
  };
  await me.getByRole('button', { name: 'Edit', exact: true }).click();
  const category = await me.getByRole('combobox', { name: 'Category', exact: true }).inputValue();
  await me.getByRole('button', { name: 'Cancel' }).click();
  await editItem({ name: 'Turkey mince', category: 'desserts' });
  await me.getByText(/^Desserts · keeps about/).waitFor();
  await shot(me, '3c-item-edited');
  await editItem({ name: 'Ground turkey', category });

  const pack = me.getByTestId('lot').first();
  await pack.getByRole('button', { name: /Change the date it went in/ }).click();
  const wentIn = pack.getByRole('textbox', { name: 'Went in on', exact: true });
  const original = await wentIn.inputValue();
  await wentIn.fill(`${original.slice(0, 4)}-09-30`);
  await pack.getByRole('button', { name: 'Save pack' }).click();
  await me.getByTestId('lot').first().getByText(/Added Sep 30/).waitFor();
  assert.equal(await me.getByTestId('lot').first().getByText('(set by you)').count(), 0, 'default best-by follows the new date');
  await me.getByTestId('lot').first().getByRole('button', { name: /Change the date it went in/ }).click();
  await me.getByTestId('lot').first().getByRole('textbox', { name: 'Went in on', exact: true }).fill(original);
  await me.getByTestId('lot').first().getByRole('button', { name: 'Save pack' }).click();
  await me.getByTestId('lot').first().getByText(/Added Oct 2/).waitFor();
  console.log('ok  an item\'s name and category, and a pack\'s date in, can be corrected from the item page');

  await me.goto(home);
  await say(me, 'how much ground turkey do we have');
  assert.match(await sheet(me).textContent(), /Ground turkey.*2 packs/);
  await me.getByRole('button', { name: 'Done' }).click();
  console.log('ok  a spoken question is answered without changing anything');

  await row(me, 'Venison').getByRole('button', { name: 'Remove one' }).click();
  await row(me, 'Venison').getByRole('button', { name: 'Remove the last one' }).click();
  await row(me, 'Venison').waitFor({ state: 'detached' });
  await shot(me, '1-inventory');
  console.log('ok  minus takes the last half pound and the item leaves the list');

  await me.goto(`${home}/settings`);
  const memberInvitedAt = Date.now() - 1000;
  await me.getByLabel('Add a member to Home').fill(member);
  await me.getByRole('button', { name: 'Send invite' }).click();
  await me.getByText(`Invite sent to ${member}.`).waitFor();
  await shot(me, '4-settings');
  console.log('ok  owner invites a member by email');

  const newOwner = `new-owner-${run}@test.dev`;
  const newOwnerInvitedAt = Date.now() - 1000;
  await me.getByLabel('Invite someone new to Frostbox').fill(newOwner);
  await me.getByRole('button', { name: 'Invite as a new owner' }).click();
  await me.getByText(`Invite sent to ${newOwner}.`, { exact: false }).waitFor();
  const fresh = await acceptInviteLink(browser, newOwner, newOwnerInvitedAt);
  await fresh.getByText('Create your household').waitFor();
  assert.equal(await fresh.getByRole('link', { name: 'Home' }).count(), 0, 'the new owner does not see the inviter\'s household');
  assert.equal((await fresh.goto(home)).status(), 404, 'the new owner cannot open the inviter\'s household');
  console.log('ok  a new owner starts with a fresh account and cannot see the inviter\'s household');

  const them = await acceptInviteLink(browser, member, memberInvitedAt);
  await them.waitForURL(home);
  assert.equal(await amountOf(them, 'Frozen pizzas').textContent(), '2');
  await them.goto(`${home}/settings`);
  assert.equal(await them.getByLabel(/Add a member to/).count(), 0, 'members do not see the invite form');
  assert.equal(await them.getByLabel('Invite someone new to Frostbox').count(), 0, 'members do not see the new-owner form');
  await them.goto(home);
  console.log('ok  invited member joins and sees the same freezer');

  await me.goto(home);
  await say(me, 'put in two bags of peas');
  await me.getByRole('button', { name: 'Save 1 change' }).click();
  await amountOf(them, 'Peas').waitFor({ timeout: 10000 });
  console.log('ok  member screen updates live when the owner adds food');

  const plus = row(them, 'Peas').getByRole('button', { name: 'Add one' });
  for (let i = 0; i < 4; i++) await plus.click({ delay: 0 });
  await toast(them).filter({ hasText: /Added 1 bag of Peas/ }).waitFor();
  await until(async () => (await amountOf(me, 'Peas').textContent()) === '6 bags', 'four quick taps all reach the other member');
  console.log('ok  quick taps on a stepper all count');

  // The worker keeps the inventory page on the device. Hold the network so only the kept copy can answer.
  const keptPeas = () => them.evaluate(async () => {
    const kept = await (await caches.open('frostbox-pages')).match(location.pathname);
    const page = new DOMParser().parseFromString((await kept?.text()) ?? '', 'text/html');
    const peas = [...page.querySelectorAll('[data-testid=item-row]')].find((r) => r.textContent.includes('Peas'));
    return peas?.querySelector('.fb-stepper__val')?.textContent;
  });
  await until(async () => (await keptPeas()) === '6 bags', 'the page as it looks after the last change is kept on the device');
  await them.context().setOffline(true);
  const reopened = await them.context().newPage();
  await reopened.goto(APP);
  assert.equal(await amountOf(reopened, 'Peas').textContent(), '6 bags', 'the app opens with no connection and shows the last change');
  await them.context().setOffline(false);
  await reopened.close();
  const phoneOfMember = them.context();
  await them.close();
  await row(me, 'Peas').getByRole('button', { name: 'Remove one' }).click();
  await toast(me).filter({ hasText: /Removed 1 bag of Peas/ }).waitFor();
  const later = await phoneOfMember.newPage();
  await later.goto(APP);
  await until(async () => (await amountOf(later, 'Peas').textContent()) === '5 bags', 'a kept page catches up with changes made while it was closed');
  console.log('ok  the app opens from the copy on the device, offline too, and catches up');

  await later.goto(`${home}/settings`);
  await later.getByRole('button', { name: 'Sign out' }).click();
  await later.waitForURL(/\/login/);
  await until(() => later.evaluate(async () => !(await caches.has('frostbox-pages'))), 'signing out clears the kept pages');
  await later.goto(APP);
  await later.waitForURL(/\/login/);
  console.log('ok  signing out leaves no inventory on the device');

  const strangerInvitedAt = Date.now() - 1000;
  assert.equal((await admin.auth.admin.inviteUserByEmail(stranger)).error, null);
  const outsider = await acceptInviteLink(browser, stranger, strangerInvitedAt);
  await outsider.getByLabel('Household name').fill('Friend house');
  await outsider.getByRole('button', { name: 'Create household' }).click();
  await outsider.waitForURL(/\/h\//);
  assert.equal((await outsider.goto(home)).status(), 404, 'stranger gets not found for another household');
  await outsider.goto(`${home}/activity`);
  assert.equal(await outsider.getByText(/Ground turkey/).count(), 0, 'stranger sees no activity from another household');
  console.log('ok  a different household cannot open yours');

  await outsider.goto(`${new URL(outsider.url()).origin}/?all=1`);
  await outsider.getByRole('navigation', { name: 'Your households' }).getByRole('link', { name: 'Friend house' }).click();
  await outsider.waitForURL(/\/h\/[^/]+$/);
  await outsider.goto(`${outsider.url()}/settings`);
  assert.equal(await outsider.getByLabel('Role').count(), 0, 'non-admin owners get no role choice');
  await outsider.getByLabel('Add a member').fill(`newcomer-${run}@test.dev`);
  await outsider.getByRole('button', { name: 'Add member' }).click();
  await outsider.getByText(/There’s no Frostbox account for newcomer-/).waitFor();
  await outsider.getByLabel('Add a member').fill(member);
  await outsider.getByRole('button', { name: 'Add member' }).click();
  await outsider.getByText(`Added ${member}.`).waitFor();
  console.log('ok  a non-admin owner can add existing users as members but cannot bring in new people');

  await me.goto(`${home}/activity`);
  await me.getByText(/by voice/).first().waitFor();
  await shot(me, '5-activity');
  console.log('ok  activity log shows who changed what, and what was spoken');

  const linkUser = `link-${run}@test.dev`;
  const generated = await admin.auth.admin.generateLink({ type: 'invite', email: linkUser, options: { redirectTo: `${APP}/login` } });
  assert.equal(generated.error, null, 'admin can make a default-template invite link');
  const viaLink = await phone(browser);
  await viaLink.goto(generated.data.properties.action_link);
  await viaLink.getByLabel('Household name').waitFor();
  console.log('ok  the link in Supabase\'s default invite email signs the person in');

  await viaLink.getByLabel('Household name').fill('Cabin');
  await viaLink.getByRole('button', { name: 'Create household' }).click();
  await viaLink.getByText('Your freezer’s empty.').waitFor();
  await viaLink.getByRole('button', { name: 'Import from file', exact: true }).last().click();
  await viaLink.locator('input[type=file]').setInputFiles(new URL('../src/lib/fixtures/freezer-inventory.csv', import.meta.url).pathname);
  await sheet(viaLink).getByText(/^39 items from freezer-inventory\.csv\./).waitFor();
  await sheet(viaLink).getByText(/11 rows had no date/).waitFor();
  const sausages = sheet(viaLink).getByTestId('draft').filter({ hasText: 'Italian sausage' });
  assert.deepEqual(await sausages.locator('.fb-action__after').allTextContents(), ['→ 1', '→ 2', '→ 3'], 'repeat rows count the rows above');
  await shot(viaLink, '6-import-review');
  await viaLink.getByRole('button', { name: 'Import 39 items' }).click();
  await sheet(viaLink).waitFor({ state: 'detached' });
  assert.equal(await toast(viaLink).textContent(), 'Imported 39 items');
  assert.equal(await viaLink.getByTestId('item-row').count(), 30, '39 rows land on 30 items');
  assert.equal(await amountOf(viaLink, 'Italian sausage').textContent(), '3');
  const phoneSize = viaLink.viewportSize();
  for (const width of [640, 760, 1023, 1024, 1280]) {
    await viaLink.setViewportSize({ width, height: 900 });
    assert.deepEqual(await overflow(viaLink), [], `nothing spills out of the list or table at ${width}px`);
  }
  await viaLink.setViewportSize(phoneSize);
  console.log('ok  long item names stay inside the list and table from tablet to desktop widths');
  await viaLink.getByRole('button', { name: 'Undo' }).click();
  await viaLink.getByText('Your freezer’s empty.').waitFor();
  console.log('ok  a spreadsheet imports into an empty freezer after review, and one Undo takes it all back out');

  const desk = await signIn(browser, owner, { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false });
  await desk.waitForURL(home);
  await desk.getByRole('complementary', { name: 'Sidebar' }).getByText('Frostbox').waitFor();
  await desk.getByRole('button', { name: 'Show packs of Ground turkey' }).click();
  await desk.getByText('Pack 2').waitFor();
  await shot(desk, '6-desktop');
  console.log('ok  desktop shows the sidebar and the table with expandable packs (signed in by emailed code)');

  const night = await phone(browser, { colorScheme: 'dark' });
  await night.context().addCookies(await me.context().cookies());
  await night.goto(home);
  await row(night, 'Frozen pizzas').waitFor();
  const bg = await night.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(11, 15, 20)', 'dark theme uses the dark bg token');
  await shot(night, '7-dark');
  console.log('ok  dark theme follows the device setting');

  console.log('\nall end-to-end checks passed');
} finally {
  await browser.close();
}

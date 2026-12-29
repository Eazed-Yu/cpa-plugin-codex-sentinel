// Run only against a local isolated CPA fixture. No model calls or changes to configuration.
// Arguments: path to the official CPAMC dist/index.html, CPA loopback origin, optional screenshot directory.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { mkdirSync } = require('node:fs');

async function test(browser) {
  const [panel, origin, output] = process.argv.slice(2);
  const url = new URL(origin);
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(process.env.SENTINEL_TEST_KEY, 'Set SENTINEL_TEST_KEY to the local test key');
  if(output) mkdirSync(output, {recursive:true});
  const page = await browser.newPage({viewport:{width:1500,height:940},locale:'zh-CN',reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(7000);
  // Only supply the official static panel. The plugin and management API are served by CPA.
  await page.route('**/management.html', r=>r.fulfill({path:resolve(panel),contentType:'text/html'}));
  await page.goto(url.origin+'/management.html');
  const pass=page.locator('input[type=password]');
  await pass.fill(process.env.SENTINEL_TEST_KEY);
  const remember=page.locator('input[type=checkbox]').first();
  if(await remember.count()&&!await remember.isChecked())await remember.check({force:true});
  await pass.press('Enter');
  await page.getByText('Codex 智能巡检',{exact:true}).first().click();
  const frame=page.frameLocator('iframe[src*="cpa-codex-sentinel"]');
  await frame.locator('#overviewAcctList').waitFor();
  const tabs=frame.locator('[data-tab]');
  assert.deepEqual(await tabs.evaluateAll(els=>els.map(el=>el.dataset.tab)),['overview','manual','schedule','history','settings']);
  const shot=async name=>{if(output)await page.screenshot({path:resolve(output,name+'.png')})};
  for (const [i,theme] of [[3,'dark'],[2,'light'],[1,'white']]) {
    await page.locator('.theme-menu > button').click();
    await page.locator('.theme-card').nth(i).click();
    await frame.locator(`html[data-theme="${theme}"]`).waitFor();
    await page.waitForTimeout(350); await shot('overview-'+theme);
  }
  for (const tab of ['manual','schedule','history','settings']) {
    await frame.locator(`[data-tab="${tab}"]`).click();
    await frame.locator(`[data-tab="${tab}"][aria-current=page]`).waitFor();
    await page.waitForTimeout(200);await shot(tab);
  }
  await frame.locator('#licenses > summary').click();
  await frame.locator('#licenses pre').filter({hasText:'MIT License'}).waitFor();
  await page.locator('.language-menu > button').click();
  await page.locator('.language-menu-option').filter({hasText:/English/}).first().click();
  await frame.locator('html[lang=en]').waitFor();
  await page.setViewportSize({width:390,height:800});
  await page.waitForTimeout(400);
  for (const tab of ['overview','manual','schedule','history','settings']) {
    await frame.locator(`[data-tab="${tab}"]`).click();
    await page.waitForTimeout(250);
    assert.ok(await frame.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1),`overflow on ${tab}`);
  }
  assert.deepEqual(errors,[]);
  console.log('CPAMC menu, authenticated iframe, five tabs, themes, English and mobile width verified.');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
  try {await test(browser)} finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

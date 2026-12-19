import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { waitForAccountsTestMail, type AccountsTestMailRecipient } from "#accounts-test-mail";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

const originValue = process.env["ACCOUNTS_TEST_HTTP_ORIGIN"];
const outageOriginValue = process.env["ACCOUNTS_TEST_HTTP_OUTAGE_ORIGIN"];
const closedOriginValue = process.env["ACCOUNTS_TEST_HTTP_CLOSED_ORIGIN"];
const databaseValue = process.env["ACCOUNTS_TEST_DATABASE_URL"];
const appDatabaseValue = process.env["ACCOUNTS_DATABASE_URL"];
const smtpPort = Number(process.env["ACCOUNTS_TEST_SMTP_PORT"]);
const chromiumExecutable = process.env["PLAYWRIGHT_CHROMIUM_EXECUTABLE"];
const trustedSourceHeader = process.env["ACCOUNTS_TRUSTED_CLIENT_IP_HEADER"] ?? "x-brief-client-ip";
const parseUrl = (value: string | undefined): URL | null => {
  try { return value ? new URL(value) : null; } catch { return null; }
};
const origin = parseUrl(originValue);
const outageOrigin = parseUrl(outageOriginValue);
const closedOrigin = parseUrl(closedOriginValue);
const database = parseUrl(databaseValue);
const appDatabase = parseUrl(appDatabaseValue);

if (!origin || origin.origin !== originValue || origin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(origin.hostname) ||
  !outageOrigin || outageOrigin.origin !== outageOriginValue || outageOrigin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(outageOrigin.hostname) || outageOrigin.hostname !== origin.hostname ||
  outageOrigin.origin === originValue || outageOrigin.origin === closedOriginValue ||
  !closedOrigin || closedOrigin.origin !== closedOriginValue || closedOrigin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(closedOrigin.hostname) || closedOrigin.origin === originValue ||
  !database || !["postgres:", "postgresql:"].includes(database.protocol) ||
  !["127.0.0.1", "[::1]"].includes(database.hostname) ||
  !/^\/accounts_test_[a-z0-9_]+$/.test(database.pathname) || database.search || database.hash ||
  !appDatabase || !["127.0.0.1", "[::1]"].includes(appDatabase.hostname) ||
  appDatabase.hostname !== database.hostname || appDatabase.port !== database.port ||
  appDatabase.pathname !== database.pathname || appDatabase.search || appDatabase.hash ||
  process.env["ACCOUNTS_APP_ORIGIN"] !== originValue || process.env["ACCOUNTS_TIER"] !== "local" ||
  process.env["ACCOUNTS_PUBLIC_REGISTRATION"] !== "true" || process.env["ACCOUNTS_SMTP_HOST"] !== "127.0.0.1" ||
  Number(process.env["ACCOUNTS_SMTP_PORT"]) !== smtpPort ||
  Boolean(process.env["ACCOUNTS_SMTP_USER"]) || Boolean(process.env["ACCOUNTS_SMTP_SECRET"]) ||
  !Number.isInteger(smtpPort) || smtpPort < 1024 || smtpPort > 65535) {
  throw new Error("Configure loopback open, closed and outage origins and SMTP capture on the same disposable accounts_test_ database and port.");
}

const pool = new pg.Pool({ connectionString: database.href, ssl: false, max: 1 });
const captureDirectory = process.env["ACCOUNTS_TEST_MAIL_DIRECTORY"];
if (!captureDirectory || !isAbsolute(captureDirectory)) {
  throw new Error("Configure the absolute isolated Accounts test mail directory.");
}
const browserRunId = randomBytes(5).toString("hex");
const browserPassword = "reader chosen password";
const recoveryPassword = "reader recovery password";
const mailbox: AccountsTestMailRecipient = `${browserRunId}-browser@example.test`;

const postOrigin = (page: Page): Promise<void> => page.setExtraHTTPHeaders({ [trustedSourceHeader]: "127.0.0.1" });

const checkErrorNavigation = async (browser: Browser, base: URL, status: 429 | 503, javaScriptEnabled: boolean): Promise<void> => {
  const page = await browser.newPage({ javaScriptEnabled });
  try {
    await postOrigin(page);
    await page.goto(new URL("/access?mode=sign-in", base).href);
    await page.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await page.getByLabel("Hasło", { exact: true }).fill(browserPassword);
    const submission = page.waitForResponse((response) =>
      response.request().isNavigationRequest() && response.request().method() === "POST");
    await page.keyboard.press("Enter");
    const result = await submission;
    assert.equal(result.status(), status);
    assert.equal(Boolean(result.headers()["retry-after"]), status === 429);
    const title = status === 429 ? "Zbyt wiele prób" : "Usługa jest chwilowo niedostępna";
    await page.getByRole("heading", { name: title }).waitFor({ state: "visible" });
    assert.equal((await page.content()).includes(mailbox), false);
    assert.equal(await page.locator("form").count(), 0);
    const back = page.getByRole("link", { name: "Wróć do logowania" });
    await page.keyboard.press("Tab");
    assert.equal(await back.evaluate((link) => document.activeElement === link), true);
    const next = page.waitForRequest((request) => request.isNavigationRequest());
    await page.keyboard.press("Enter");
    assert.equal((await next).method(), "GET");
    await page.waitForURL(new URL("/access", base).href);
  } finally {
    await page.close();
  }
};

const waitForReaderStatus = async (page: Page, expectedText: string): Promise<void> => {
  const main = page.getByRole("main", { name: "Konto" });
  await main.waitFor({ state: "visible" });
  const status = main.getByRole("status").filter({ hasText: expectedText });
  await status.waitFor({ state: "visible" });
  assert.equal((await status.textContent())?.trim(), expectedText);
  const expectedTone = expectedText === "Konto aktywne" ? "bg-emerald-50" : "bg-amber-50";
  assert.ok((await status.getAttribute("class"))?.split(" ").includes(expectedTone));
};

type TestPassword = typeof browserPassword | typeof recoveryPassword;

const signInReader = async (page: Page, password: TestPassword): Promise<void> => {
  await page.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
  await page.getByLabel("Hasło", { exact: true }).fill(password);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/account(?:\?.*)?$/);
  await waitForReaderStatus(page, "Konto aktywne");
};

const signOutReader = async (page: Page): Promise<void> => {
  const account = page.getByRole("main", { name: "Konto" });
  const form = account.locator("form");
  assert.equal(await form.getAttribute("action"), "/api/accounts/sign-out",
    "the authenticated account has the exact native sign-out destination");
  assert.equal(await form.getAttribute("method"), "post");
  await account.getByRole("button", { name: "Wyloguj się", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/access\?mode=sign-in$/);
  await page.getByRole("main", { name: "Zaloguj się" }).waitFor({ state: "visible" });
  await page.getByLabel("Adres e-mail", { exact: true }).waitFor({ state: "visible" });
  assert.equal((await page.context().cookies()).some(({ name }) => name.includes("session_token")), false,
    "keyboard sign-out clears the session cookie without inspecting its value");
};

const capturedCode = async (recipient: AccountsTestMailRecipient, index = 0): Promise<string> => {
  const message = await waitForAccountsTestMail(captureDirectory, recipient, index);
  const code = /(?:Tw=C3=B3j|Twój) kod:?\s*(\d{8})/i.exec(message)?.[1];
  assert.ok(code, "local SMTP capture contains the confirmation code for the requested recipient");
  return code;
};

const countRows = async (table: "user" | "session", email: string): Promise<number> => {
  const query = table === "user"
    ? 'SELECT count(*)::int AS count FROM accounts."user" WHERE email=$1'
    : 'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1';
  const { rows } = await pool.query<{ readonly count: number }>(query, [email]);
  return rows.at(0)?.count ?? 0;
};
const waitForNextAdmissionMinute = async (): Promise<void> => {
  const deadline = Date.now() + 65_000;
  const readDatabaseMilliseconds = async (): Promise<number> => {
    const { rows } = await pool.query<{ readonly milliseconds: string }>(
      "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text AS milliseconds",
    );
    const milliseconds = Number(rows.at(0)?.milliseconds);
    assert.ok(Number.isSafeInteger(milliseconds), "PostgreSQL clock returns a finite millisecond timestamp");
    return milliseconds;
  };
  const currentMilliseconds = await readDatabaseMilliseconds();
  const nextMinute = Math.floor(currentMilliseconds / 60_000) * 60_000 + 60_000;
  while (Date.now() < deadline) {
    const databaseMilliseconds = await readDatabaseMilliseconds();
    if (databaseMilliseconds >= nextMinute) { return; }
    await delay(Math.min(200, nextMinute - databaseMilliseconds));
  }
  assert.fail("PostgreSQL clock did not advance to the next admission minute before the browser deadline.");
};
const emailVerifiedFor = async (email: string): Promise<boolean | null> => {
  const { rows } = await pool.query<{ readonly verified: boolean }>(
    'SELECT "emailVerified" AS verified FROM accounts."user" WHERE email=$1',
    [email],
  );
  return rows.at(0)?.verified ?? null;
};
const pendingSnapshotFor = async (email: string): Promise<Readonly<{
  readonly id: string;
  readonly verified: boolean;
  readonly updatedAt: Date;
  readonly credentials: number;
  readonly passwordHash: string | null;
  readonly sessions: number;
  readonly proofs: number;
}> | null> => {
  const { rows } = await pool.query<{
    readonly id: string;
    readonly verified: boolean;
    readonly updatedAt: Date;
    readonly credentials: number;
    readonly passwordHash: string | null;
    readonly sessions: number;
    readonly proofs: number;
  }>(
    `SELECT u.id, u."emailVerified" AS verified, u."updatedAt" AS "updatedAt",
      (SELECT count(*)::int FROM accounts.account a WHERE a."userId"=u.id AND a."providerId"='credential') AS credentials,
      (SELECT a.password FROM accounts.account a WHERE a."userId"=u.id AND a."providerId"='credential' LIMIT 1) AS "passwordHash",
      (SELECT count(*)::int FROM accounts.session s WHERE s."userId"=u.id) AS sessions,
      (SELECT count(*)::int FROM accounts.verification v WHERE v.identifier LIKE '%' || $1 || '%') AS proofs
     FROM accounts."user" u WHERE u.email=$1`,
    [email],
  );
  return rows.at(0) ?? null;
};

await describe("Accounts native browser journey", { concurrency: false }, async () => {
  before(async () => {
    const { rows } = await pool.query<{ readonly name: string; readonly schemaExists: boolean }>(
      "SELECT current_database() AS name, EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name='accounts') AS \"schemaExists\"",
    );
    assert.match(rows.at(0)?.name ?? "", /^accounts_test_/);
    assert.equal(rows.at(0)?.schemaExists, true, "the disposable database must already be migrated");
  });
  after(async () => {
    await pool.end();
  });

  await test("closed enrollment and inert preview", async () => {
    const browser: Browser = await chromium.launch({
      headless: true,
      ...(chromiumExecutable ? { executablePath: chromiumExecutable } : {}),
    });
    const context: BrowserContext = await browser.newContext();
    try {
      const page = await context.newPage();
      await postOrigin(page);
      await page.goto(new URL("/access?mode=register", closedOrigin).href);
      const closedMain = page.getByRole("main", { name: "Utwórz konto" });
      await closedMain.waitFor({ state: "visible" });
      assert.equal(await closedMain.getByRole("heading", { level: 1, name: "Utwórz konto" }).count(), 1,
        "the main landmark is named by its visible level-one heading");
      const closedStatus = closedMain.getByRole("status");
      assert.equal((await closedStatus.textContent())?.trim(), "Rejestracja jest obecnie zamknięta.");
      assert.equal(await closedStatus.getAttribute("aria-live"), "polite",
        "closed registration feedback uses the polite live status");
      const navigation = page.getByRole("navigation", { name: "Nawigacja po koncie" });
      assert.equal(await navigation.getByRole("link", { name: "Zaloguj się", exact: true }).count(), 1);
      assert.equal(await navigation.getByRole("link", { name: "Załóż konto", exact: true }).count(), 0);
      assert.equal(await page.getByLabel("Adres e-mail", { exact: true }).count(), 0,
        "closed registration has no form to submit");
      await navigation.getByRole("link", { name: "Zaloguj się", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/access\?mode=sign-in$/);
      assert.equal(await navigation.getByRole("link", { name: "Odzyskaj hasło", exact: true }).count(), 1,
        "closed registration leaves the sign-in path to the usable recovery link");
      await navigation.getByRole("link", { name: "Odzyskaj hasło", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/access\?mode=recover$/);
      await page.getByLabel("Adres e-mail", { exact: true }).waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Wyślij kod", exact: true }).waitFor({ state: "visible" });
      const recoveryForm = page.locator("form");
      assert.equal(await recoveryForm.getAttribute("action"), "/api/accounts/recover",
        "the native recovery form posts to the literal approved endpoint");
      assert.equal(await recoveryForm.getAttribute("method"), "post");
      assert.deepEqual(await recoveryForm.locator("label").allTextContents(), ["Adres e-mail"]);

      await page.goto(new URL("/access?mode=register&status=invalid", origin).href);
      const invalidMain = page.getByRole("main", { name: "Utwórz konto" });
      await invalidMain.waitFor({ state: "visible" });
      assert.equal((await invalidMain.getByRole("alert").textContent())?.trim(),
        "Nie udało się utworzyć konta. Sprawdź adres e-mail i spróbuj ponownie.",
        "invalid feedback is exposed through the alert role");

      const pendingEmail: AccountsTestMailRecipient = `${browserRunId}-closed-preview@example.test`;
      await page.goto(new URL("/access?mode=register", origin).href);
      await page.getByLabel("Adres e-mail", { exact: true }).fill(pendingEmail);
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/access\?mode=confirm&status=sent$/);
      assert.match(await waitForAccountsTestMail(captureDirectory, pendingEmail, 0), /(?:Tw=C3=B3j|Twój) kod:?\s*\d{8}/i,
        "registration proof is delivered to the requested mailbox");
      const sentMain = page.getByRole("main", { name: "Potwierdź adres e-mail" });
      await sentMain.waitFor({ state: "visible" });
      const sentStatus = sentMain.getByRole("status");
      assert.equal((await sentStatus.textContent())?.trim(),
        "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.");
      assert.equal(await sentStatus.getAttribute("aria-live"), "polite");
      const beforePreview = await pendingSnapshotFor(pendingEmail);
      assert.ok(beforePreview);
      assert.equal(beforePreview.verified, false);
      assert.equal(beforePreview.credentials, 1, "the already-created pending fixture is captured before preview");
      assert.equal(beforePreview.sessions, 0);
      const capturedBeforePreview = await readFile(join(captureDirectory, pendingEmail), "utf8");

      await page.goto(new URL("/access?mode=confirm&status=sent", origin).href);
      const confirmationMain = page.getByRole("main", { name: "Potwierdź adres e-mail" });
      await confirmationMain.waitFor({ state: "visible" });
      const confirmationForm = confirmationMain.locator("form");
      assert.equal(await confirmationForm.getAttribute("action"), "/api/accounts/confirm",
        "the confirmation form posts to the literal approved endpoint");
      assert.equal(await confirmationForm.getAttribute("method"), "post");
      const confirmationFields = await confirmationForm.locator("input").all();
      assert.deepEqual(await Promise.all(confirmationFields.map((field) => field.getAttribute("name"))),
        ["email", "code", "password"], "confirmation controls preserve their order");
      assert.deepEqual(await confirmationForm.locator("label").allTextContents(),
        ["Adres e-mail", "Kod z e-maila", "Hasło"]);
      await page.getByLabel("Adres e-mail", { exact: true }).waitFor({ state: "visible" });
      const codeField = page.getByLabel("Kod z e-maila", { exact: true });
      assert.equal(await codeField.getAttribute("aria-describedby"), "code-instruction");
      assert.equal((await confirmationMain.locator("#code-instruction").textContent())?.trim(), "Wpisz 8 cyfr.");
      assert.equal((await page.getByLabel("Adres e-mail", { exact: true }).inputValue()) === "", true,
        "preview leaves the email field blank");
      assert.equal((await page.getByLabel("Kod z e-maila", { exact: true }).inputValue()) === "", true,
        "preview leaves the code field blank");
      assert.equal((await page.getByLabel("Hasło", { exact: true }).inputValue()) === "", true,
        "preview leaves the password field blank");
      assert.equal(new URL(page.url()).searchParams.has("email"), false);
      const afterOpenPreview = await pendingSnapshotFor(pendingEmail);
      assert.equal(JSON.stringify(afterOpenPreview) === JSON.stringify(beforePreview), true,
        "an open confirmation GET does not change pending identity, proof, credential, or session state");
      for (const path of ["/access?mode=confirm", "/access?mode=confirm&status=sent"]) {
        await page.goto(new URL(path, closedOrigin).href);
        const closedConfirmation = page.getByRole("main", { name: "Potwierdź adres e-mail" });
        await closedConfirmation.waitFor({ state: "visible" });
        assert.equal(await closedConfirmation.locator("form").count(), 0, "closed confirmation has no submit action");
        assert.equal((await closedConfirmation.getByRole("status").textContent())?.trim(),
          "Rejestracja jest obecnie zamknięta.");
        assert.equal(await closedConfirmation.getByText(
          "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.",
          { exact: true },
        ).count(), 0);
        assert.equal(await closedConfirmation.getByRole("link", { name: "Zaloguj się", exact: true }).getAttribute("href"),
          "/access?mode=sign-in");
      }

      const closedPost = await page.request.post(new URL("/api/accounts/confirm", closedOrigin).href, {
        headers: { Origin: closedOrigin.origin, [trustedSourceHeader]: "127.0.0.1" },
        form: { email: pendingEmail, code: await capturedCode(pendingEmail), password: browserPassword },
        maxRedirects: 0,
      });
      assert.equal(closedPost.status(), 303);
      assert.equal(closedPost.headers()["location"], "/access?mode=sign-in");
      assert.equal(closedPost.headers()["set-cookie"], undefined);
      const afterClosedAttempt = await pendingSnapshotFor(pendingEmail);
      assert.equal(JSON.stringify(afterClosedAttempt) === JSON.stringify(beforePreview), true,
        "closed confirmation preserves pending identity, proof, credential, and session state even after direct POST");
      const capturedAfterPreview = await readFile(join(captureDirectory, pendingEmail), "utf8");
      assert.equal(capturedAfterPreview === capturedBeforePreview, true,
        "confirmation previews and closed submission send no additional message");
      assert.equal((await context.cookies()).some(({ name }) => name.includes("session_token")), false);
    } finally {
      await context.close();
      await browser.close();
    }
  });

  await test("password recovery signs in separately and revokes old browsers", async () => {
    const browser: Browser = await chromium.launch({
      headless: true,
      ...(chromiumExecutable ? { executablePath: chromiumExecutable } : {}),
    });
    const enrollmentContext: BrowserContext = await browser.newContext();
    const previewContext: BrowserContext = await browser.newContext();
    const signedOutContext: BrowserContext = await browser.newContext();
    try {
    const enrollmentPage = await enrollmentContext.newPage();
    await postOrigin(enrollmentPage);
    await enrollmentPage.goto(origin.origin);
    await enrollmentPage.getByRole("link", { name: "Załóż konto" }).focus();
    await enrollmentPage.keyboard.press("Enter");
    await enrollmentPage.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await enrollmentPage.keyboard.press("Enter");
    await enrollmentPage.waitForURL(/\/access\?mode=confirm&status=sent$/);
    await enrollmentPage.getByRole("main", { name: "Potwierdź adres e-mail" }).waitFor({ state: "visible" });
    await enrollmentPage.getByText(
      "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.",
      { exact: true },
    ).waitFor({ state: "visible" });

    const verificationBeforePreview = await emailVerifiedFor(mailbox);
    assert.equal(verificationBeforePreview, false, "registration leaves the mailbox pending before a preview GET");
    const beforePreview = {
      users: await countRows("user", mailbox),
      sessions: await countRows("session", mailbox),
    };
    const previewPage = await previewContext.newPage();
    await postOrigin(previewPage);
    await previewPage.goto(new URL("/access?mode=confirm&status=sent", origin).href);
    await previewPage.getByLabel("Adres e-mail", { exact: true }).waitFor({ state: "visible" });
    assert.deepEqual(
      { users: await countRows("user", mailbox), sessions: await countRows("session", mailbox) },
      beforePreview,
      "opening confirmation in another context does not activate the mailbox or create a session",
    );
    assert.equal(await emailVerifiedFor(mailbox), false,
      "opening confirmation in another context leaves the persisted mailbox unverified");

    const code = await capturedCode(mailbox);
    await enrollmentPage.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await enrollmentPage.getByLabel("Kod z e-maila", { exact: true }).fill(code);
    await enrollmentPage.getByLabel("Hasło", { exact: true }).fill(browserPassword);
    await enrollmentPage.keyboard.press("Enter");
    await enrollmentPage.waitForURL(/\/access\?mode=sign-in&status=confirmed$/);
    await enrollmentPage.getByText("Adres potwierdzony. Możesz się zalogować.").waitFor({ state: "visible" });
    assert.equal((await enrollmentContext.cookies()).some(({ name }) => name.includes("session_token")), false,
      "mailbox confirmation does not sign the reader in");
    assert.equal(await countRows("session", mailbox), 0);

    await signInReader(enrollmentPage, browserPassword);
    await previewPage.goto(new URL("/access?mode=sign-in", origin).href);
    await signInReader(previewPage, browserPassword);
    assert.equal(await countRows("session", mailbox), 2);

    assert.equal((await enrollmentContext.cookies()).some(({ name }) => name.includes("session_token")), true,
      "the healthy signed-in browser context has a session cookie before the isolated outage request");
    const outageAccountUrl = new URL("/account", outageOrigin).href;
    await enrollmentPage.goto(outageAccountUrl);
    await waitForReaderStatus(enrollmentPage, "Nie możemy teraz sprawdzić sesji. Spróbuj ponownie.");
    const outageMain = enrollmentPage.getByRole("main", { name: "Konto" });
    const retryLink = outageMain.getByRole("link", { name: "Spróbuj ponownie", exact: true });
    assert.equal(await retryLink.getAttribute("href"), "/account",
      "the unavailable session retry uses the fixed local account path");
    assert.equal(await outageMain.getByRole("button", { name: "Wyloguj się", exact: true }).count(), 0,
      "an unavailable account read exposes no sign-out action");
    assert.equal(await outageMain.getByText("Konto aktywne", { exact: true }).count(), 0,
      "an unavailable account read exposes no active status");
    await retryLink.focus();
    const retryResponse = enrollmentPage.waitForResponse((response) => {
      const responseUrl = new URL(response.url());
      return response.request().method() === "GET" && responseUrl.origin === outageOrigin.origin &&
        responseUrl.pathname === "/account";
    });
    await enrollmentPage.keyboard.press("Enter");
    assert.equal((await retryResponse).status(), 200,
      "keyboard activation of retry receives the isolated account destination");
    await waitForReaderStatus(enrollmentPage, "Nie możemy teraz sprawdzić sesji. Spróbuj ponownie.");
    assert.equal(await enrollmentPage.getByRole("main", { name: "Konto" })
      .getByRole("button", { name: "Wyloguj się", exact: true }).count(), 0);

    await enrollmentPage.goto(new URL("/account", origin).href);
    await waitForReaderStatus(enrollmentPage, "Konto aktywne");

    const signedOutPage = await signedOutContext.newPage();
    await postOrigin(signedOutPage);
    await signedOutPage.goto(new URL("/access?mode=sign-in", origin).href);
    await signInReader(signedOutPage, browserPassword);
    assert.equal(await countRows("session", mailbox), 3, "the recovery actor first creates its own session");
    await signOutReader(signedOutPage);
    assert.equal(await countRows("session", mailbox), 2,
      "sign-out before recovery revokes the actor's current session and retains the other two");

    await signedOutPage.getByRole("link", { name: "Odzyskaj hasło" }).focus();
    await signedOutPage.keyboard.press("Enter");
    await signedOutPage.waitForURL(/\/access\?mode=recover$/);
    await signedOutPage.locator("form").evaluate((form) => form.setAttribute("novalidate", ""));
    await signedOutPage.getByLabel("Adres e-mail", { exact: true }).fill("invalid-email");
    await signedOutPage.keyboard.press("Enter");
    await signedOutPage.waitForURL(/\/access\?mode=recover&status=invalid$/, { timeout: 6000 });
    const retryRecovery = signedOutPage.locator("form");
    assert.equal(await retryRecovery.getAttribute("action"), "/api/accounts/recover");
    assert.deepEqual(await retryRecovery.locator("input").evaluateAll((fields) =>
      fields.map((field) => field.getAttribute("name"))), ["email"]);
    assert.equal((await signedOutPage.getByRole("main").getByRole("alert").textContent())?.trim(),
      "Nie udało się wysłać prośby. Sprawdź adres e-mail i spróbuj ponownie.");
    await signedOutPage.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await waitForNextAdmissionMinute();
    const capturedBeforeRepeat = await readFile(join(captureDirectory, mailbox), "utf8");
    await pool.query("DELETE FROM accounts.admission_bucket WHERE scope='mail-minute'");
    await enrollmentPage.goto(new URL("/access?mode=register", origin).href);
    await enrollmentPage.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await enrollmentPage.keyboard.press("Enter");
    await enrollmentPage.waitForURL(/\/access\?mode=confirm&status=sent$/);
    await enrollmentPage.getByText(
      "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.",
      { exact: true },
    ).waitFor({ state: "visible" });
    assert.equal(await emailVerifiedFor(mailbox), true, "verified account remains verified after duplicate registration");
    assert.equal(await countRows("user", mailbox), 1, "duplicate registration does not create another account");
    assert.equal(await countRows("session", mailbox), 2, "duplicate registration does not change existing sessions");
    assert.equal(await readFile(join(captureDirectory, mailbox), "utf8"), capturedBeforeRepeat,
      "verified registration displays neutral copy without another delivery");
    await pool.query("DELETE FROM accounts.admission_bucket WHERE scope='mail-minute'");
    const recoveryResponse = signedOutPage.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === "/api/accounts/recover",
    );
    await signedOutPage.keyboard.press("Enter");
    assert.equal((await recoveryResponse).status(), 303, "the recovery form receives its fixed neutral response");
    await signedOutPage.waitForURL(/\/access\?mode=reset&status=sent$/);
    await signedOutPage.getByText(
      "Jeśli konto z tym adresem istnieje i jest aktywne, wyślemy na niego wiadomość z kodem zmiany hasła.",
      { exact: true },
    ).waitFor({ state: "visible" });

    const recoveryCode = await capturedCode(mailbox, 1);
    assert.equal((await signedOutContext.cookies()).some(({ name }) => name.includes("session_token")), false,
      "recovery starts without a signed-in session");
    await signedOutPage.getByLabel("Adres e-mail", { exact: true }).fill(mailbox);
    await signedOutPage.getByLabel("Kod z e-maila", { exact: true }).fill(recoveryCode);
    await signedOutPage.getByLabel("Nowe hasło", { exact: true }).fill(recoveryPassword);
    await signedOutPage.keyboard.press("Enter");
    await signedOutPage.waitForURL(/\/access\?mode=sign-in&status=reset$/);
    await signedOutPage.getByText("Hasło zostało zmienione. Zaloguj się nowym hasłem.", { exact: true })
      .waitFor({ state: "visible" });
    assert.equal((await signedOutContext.cookies()).some(({ name }) => name.includes("session_token")), false,
      "password reset does not sign the recovery actor in");
    assert.equal(await countRows("session", mailbox), 0,
      "password reset revokes the two prior browser sessions");

    for (const readerPage of [enrollmentPage, previewPage]) {
      await readerPage.goto(new URL("/account", origin).href);
      await readerPage.waitForURL(/\/access\?mode=sign-in(?:&status=\w+)?$/);
      assert.equal(await readerPage.getByText("Konto aktywne", { exact: true }).count(), 0,
        "a prior browser loses active status after password reset");
    }

    await signInReader(signedOutPage, recoveryPassword);
    assert.equal(await countRows("session", mailbox), 1,
      "fresh credentials grant a separate session after the recovery form completes");
    await signOutReader(signedOutPage);
    assert.equal(await countRows("session", mailbox), 0,
      "keyboard sign-out revokes the authenticated browser session");

    // Final disposable fixture. Fill the current and next minute without racing a clock rollover.
    await pool.query(`INSERT INTO accounts.admission_bucket (scope,pseudonymous_key,bucket_start,expires_at,count)
      SELECT 'deployment', prior.pseudonymous_key, slot, slot + interval '48 hours', 300
      FROM (SELECT pseudonymous_key FROM accounts.admission_bucket WHERE scope='deployment'
            ORDER BY bucket_start DESC LIMIT 1) prior
      CROSS JOIN generate_series(date_trunc('minute', now()), date_trunc('minute', now()) + interval '1 minute', interval '1 minute') slot
      ON CONFLICT (scope,pseudonymous_key,bucket_start) DO UPDATE SET count = 300`);
    for (const enabled of [true, false]) {
      await checkErrorNavigation(browser, origin, 429, enabled);
      await checkErrorNavigation(browser, outageOrigin, 503, enabled);
    }
    } finally {
      await Promise.all([enrollmentContext.close(), previewContext.close(), signedOutContext.close()]);
      await browser.close();
    }
  });
});

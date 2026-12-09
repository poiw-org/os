import { test, expect, KEY_IDS, KEYS, PASSWORD, USERS } from './fixtures';

const firstId = KEY_IDS.first;
const secondId = KEY_IDS.second;
const short = (id: string) => id.slice(0, 8);

test.describe('signed in', () => {
	test('avatar opens settings and saves the display name', async ({ page, api }) => {
		await page.goto('/os');
		await page.getByRole('button', { name: 'Settings' }).locator('visible=true').click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('tab', { name: 'Profile' })).toBeVisible();
		await dialog.getByLabel('Display name').fill('boss');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'PATCH /rest/v1/profiles')?.body)
			.toEqual({ nickname: 'boss' });
	});

	test('the homepage links to the dashboard and its avatar opens settings', async ({ page }) => {
		await page.goto('/');
		await expect(
			page.getByRole('link', { name: /dashboard/i, includeHidden: true })
		).toHaveAttribute('href', '/os');
		await page.screenshot({ path: test.info().outputPath('home.png') });
		await page.getByRole('button', { name: 'Settings' }).click();
		await expect(page.getByRole('dialog').getByRole('tab', { name: 'Profile' })).toBeVisible();
	});

	test('users -> keys -> entries drill-down', async ({ page }) => {
		await page.goto('/os');
		await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
		await expect(
			page.locator('#results').getByRole('link', { name: /alice@example\.test/ })
		).toBeVisible();
		// Carol has no keys, so she is hidden until asked for.
		await expect(page.getByText('carol@example.test')).toBeHidden();
		await page.getByRole('button', { name: /Show 1 users without keys/ }).click();
		await expect(
			page.locator('#results').getByRole('link', { name: /carol@example\.test/ })
		).toBeVisible();

		await page
			.locator('#results')
			.getByRole('link', { name: /bob@example\.test/ })
			.click();
		await expect(page).toHaveURL(new RegExp(`/os/users/${USERS[1].id}`));
		await expect(page.getByText('1 key', { exact: true })).toBeVisible();
		await page.getByRole('link', { name: new RegExp(short(secondId)) }).click();
		await expect(page).toHaveURL(new RegExp(`/os/keys/${secondId}`));
		await expect(page.getByText('ENABLED')).toBeVisible();
		await page
			.getByRole('navigation', { name: 'Breadcrumb' })
			.getByRole('link', { name: 'bob@example.test' })
			.click();
		await expect(page).toHaveURL(/\/os\/users\//);
	});

	test('home search finds users by tag serial number', async ({ page }) => {
		await page.goto('/os');
		await page.getByPlaceholder('Search users').fill('04F6E5');
		await expect(
			page.locator('#results').getByRole('link', { name: /bob@example\.test/ })
		).toBeVisible();
		await expect(
			page.locator('#results').getByRole('link', { name: /alice@example\.test/ })
		).toBeHidden();
	});

	test('user page lists keys and recent entries and pre-selects the user for a new key', async ({
		page
	}) => {
		await page.goto(`/os/users/${USERS[0].id}`);
		await expect(page.getByText('Timeline')).toBeVisible();
		await expect(page.getByRole('link', { name: new RegExp(short(firstId)) })).toBeVisible();
		// Issue key opens a menu: an NFC tag key or a virtual key, with the user carried along.
		await page.getByRole('main').getByRole('button', { name: 'Issue key' }).click();
		await expect(page.getByText('No tag. It unlocks the door remotely')).toBeVisible();
		await page.getByRole('link', { name: /Virtual key/ }).click();
		await expect(page).toHaveURL(/\/os\/keys\/create\?type=virtual&user=/);
		await expect(page.getByText('alice@example.test').first()).toBeVisible();
	});

	test('admin changes a member email after confirming', async ({ page, api }) => {
		await page.goto(`/os/users/${USERS[1].id}`);
		await page.getByLabel('New email').fill('new-bob@example.test');
		await page.getByRole('main').getByRole('button', { name: 'Change email' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Change email' }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /functions/v1/keys')?.body)
			.toEqual({ action: 'change_email', user_id: USERS[1].id, email: 'new-bob@example.test' });
		await expect(page.getByText('Email changed.')).toBeVisible();
	});

	test('changes stream in without a reload', async ({ page, api }) => {
		await page.goto(`/os/keys/${firstId}`);
		await page.locator('div.cursor-pointer').first().waitFor();
		const before = await page.locator('div.cursor-pointer').count();

		// There is no visible connection state, so keep pushing until the channel has joined.
		// Pushes are idempotent: rows are upserted by id.
		await expect(async () => {
			api.push('entries', 'INSERT', {
				id: 99,
				key_id: firstId,
				type: 'failed',
				reason: 'KeyBlacklisted',
				created_at: '2026-03-01T11:59:00.000Z',
				metadata: {}
			});
			await expect(page.locator('div.cursor-pointer')).toHaveCount(before + 1, { timeout: 500 });
		}).toPass();

		// ...and so does another admin disabling the key.
		await expect(async () => {
			api.push('keys', 'UPDATE', { ...api.keys[0], disabled: true });
			await expect(page.getByText('DISABLED')).toBeVisible({ timeout: 500 });
		}).toPass();
	});

	test('key detail shows access log', async ({ page }) => {
		await page.goto(`/os/keys/${firstId}`);
		await expect(page.getByRole('heading', { name: 'Log' })).toBeVisible();
		// Log rows are icon-only until expanded and newest first, so the first one is the failed entry.
		await page.locator('div.cursor-pointer').first().click();
		await expect(page.getByText('Reason: KeyExpired')).toBeVisible();
		await expect(page.getByText('Serial Number from Tag: 04A1B2C3D4E5F6')).toBeVisible();
	});

	test('unknown key shows a message', async ({ page }) => {
		await page.goto('/os/keys/00000000-0000-4000-8000-00000000dead');
		await expect(page.getByText('Key not found.')).toBeVisible();
	});

	test('disable then enable a key', async ({ page, api }) => {
		await page.goto(`/os/keys/${firstId}`);
		await page.getByRole('button', { name: 'DISABLE' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Disable key' }).click();
		await expect(page.getByText('DISABLED', { exact: true })).toBeVisible();
		await expect(page.getByRole('status')).toContainText('Key disabled.');
		expect(api.keys[0].disabled).toBe(true);
		await page.getByRole('button', { name: 'ENABLE' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Enable key' }).click();
		await expect(page.getByText('ENABLED', { exact: true })).toBeVisible();
		expect(api.keys[0].disabled).toBe(false);
	});

	test('delete a key', async ({ page, api }) => {
		await page.goto(`/os/keys/${secondId}`);
		await page.getByRole('button', { name: 'DELETE' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Delete key' }).click();
		await expect(page).toHaveURL(/\/os$/);
		expect(api.calls).toContain('DELETE /rest/v1/keys');
		expect(api.keys.map((k) => k.id)).toEqual([firstId]);
	});

	test('issue a new key', async ({ page, api }) => {
		await page.goto('/os/keys/create');
		await page.getByRole('combobox', { name: 'User' }).fill('bob');
		await page.keyboard.press('Enter');
		await page.getByPlaceholder('Tag S/N').fill('0499887766');
		await page.locator('#issue').getByRole('button', { name: 'Issue key' }).click();
		await expect(page).toHaveURL(new RegExp(`/os/keys/${KEY_IDS.created}`));
		const issue = api.bodies.find((b) => b.call === 'POST /functions/v1/keys')?.body;
		expect(issue).toMatchObject({
			action: 'issue',
			user_id: USERS[1].id,
			serial_number: '0499887766'
		});
	});

	test('issuing for a tag that is already bound shows the error', async ({ page }) => {
		await page.goto('/os/keys/create');
		await page.getByRole('combobox', { name: 'User' }).fill('bob');
		await page.keyboard.press('Enter');
		await page.getByPlaceholder('Tag S/N').fill('DUPLICATE');
		await page.locator('#issue').getByRole('button', { name: 'Issue key' }).click();
		await expect(page.getByRole('alert')).toContainText('This tag is already bound to a key');
		await expect(page).toHaveURL(/\/os\/keys\/create/);
	});

	test('creating without a user is refused', async ({ page, api }) => {
		await page.goto('/os/keys/create');
		await page.getByPlaceholder('Tag S/N').fill('0499887766');
		await page.locator('#issue').getByRole('button', { name: 'Issue key' }).click();
		await expect(page.getByRole('alert')).toContainText('Select a user first.');
		expect(api.calls).not.toContain('POST /functions/v1/keys');
	});

	test('cancelling a confirmation changes nothing', async ({ page, api }) => {
		await page.goto(`/os/keys/${secondId}`);
		await page.getByRole('button', { name: 'DELETE' }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByText('Delete this key?')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		expect(api.calls).not.toContain('DELETE /rest/v1/keys');
		await expect(page).toHaveURL(new RegExp(`/os/keys/${secondId}`));
	});

	test('the user picker filters, supports the keyboard and can be changed', async ({ page }) => {
		await page.goto('/os/keys/create');
		const picker = page.getByRole('combobox', { name: 'User' });
		await picker.click();
		await expect(page.getByRole('option')).toHaveCount(3);
		await picker.fill('car');
		await expect(page.getByRole('option')).toHaveCount(1);
		await picker.fill('zzz');
		await expect(page.getByText('No users match')).toBeVisible();
		await picker.fill('');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Change' })).toBeVisible();
		await page.getByRole('button', { name: 'Change' }).click();
		await expect(picker).toBeFocused();
	});

	test('validity presets set the expiry and the summary follows', async ({ page }) => {
		await page.goto('/os/keys/create');
		await page.getByRole('button', { name: '6 months' }).click();
		await expect(page.getByRole('button', { name: '6 months' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(page.getByText('184 days')).toBeVisible();
	});

	test('renew a key', async ({ page, api }) => {
		await page.goto(`/os/keys/${firstId}`);
		await page.getByRole('button', { name: 'Renew', exact: true }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('heading', { name: `Renew ${short(firstId)}` })).toBeVisible();
		await expect(dialog.getByText('alice@example.test')).toBeVisible();
		await dialog.getByRole('button', { name: 'Renew', exact: true }).click();
		// A key on a tag tells the admin the tag still carries the old token.
		await expect(dialog.getByRole('status')).toContainText('Reflash the tag');
		const renew = api.bodies.find((b) => b.call === 'POST /functions/v1/keys')?.body;
		expect(renew).toMatchObject({ action: 'renew', id: firstId });
	});

	test('allowing make release answers only to this computer', async ({ page, api }) => {
		const state = 'abcdefghijklmnop';
		const challenge = 'a'.repeat(43);
		await page.goto('/os/firmware/authorize?port=80&state=x&challenge=y');
		await expect(page.getByRole('alert')).toContainText('not valid');
		await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0);

		await page.route('http://127.0.0.1:49152/**', (route) => route.fulfill({ body: 'ok' }));
		await page.goto(`/os/firmware/authorize?port=49152&state=${state}&challenge=${challenge}`);
		await page.getByRole('button', { name: 'Allow' }).click();
		await page.waitForURL(`http://127.0.0.1:49152/callback?code=the-code&state=${state}`);
		expect(
			api.bodies.find((b) => b.call === 'POST /functions/v1/firmware-cli-auth')?.body
		).toMatchObject({ action: 'authorize', challenge });
	});

	test('an admin sees the door connected and uses its console', async ({ page, api }) => {
		await page.goto('/os');
		await page.getByRole('button', { name: 'Devices' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Connected' })).toBeVisible();
		await page.getByRole('button', { name: 'Connect' }).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('log')).toContainText('hello from the door');
		await dialog.getByLabel('Command').fill('status');
		await dialog.getByRole('button', { name: 'Send' }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/rpc/send_door_command')?.body)
			.toMatchObject({ door: 'front', command: 'status' });
	});

	test('firmware is approved only from the link for its own hash', async ({ page, api }) => {
		const sha256 = 'a'.repeat(64);
		await page.goto('/os/firmware');
		await expect(page.getByText('Waiting for approval')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

		await page.goto(`/os/firmware/rel1?sha256=${'b'.repeat(64)}`);
		await expect(page.getByRole('alert')).toContainText('cannot be approved');
		await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

		await page.goto(`/os/firmware/rel1?sha256=${sha256}`);
		await expect(page.getByText('You do not know what is in this binary')).toHaveCount(0);
		await page.getByRole('button', { name: 'Approve' }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/rpc/approve_firmware')?.body)
			.toEqual({ release: 'rel1', expected_sha256: sha256 });
	});

	for (const uploader of ['b2222222-0000-4000-8000-000000000002', null])
		test(`approving a build from ${uploader ? 'someone else' : 'an unknown uploader'} takes the typed warning`, async ({
			page,
			api
		}) => {
			const sha256 = 'a'.repeat(64);
			api.firmwareUploadedBy = uploader;
			await page.goto(`/os/firmware/rel1?sha256=${sha256}`);

			const warning = page.getByRole('alert');
			await expect(warning).toContainText('You do not know what is in this binary');
			await expect(warning).toContainText('check the code yourself');
			await expect(warning.locator('[data-scene="scared"]')).toBeAttached();

			const approve = page.getByRole('button', { name: 'Approve' });
			const box = warning.getByRole('textbox');
			await expect(approve).toBeDisabled();
			for (const wrong of ['this is', 'This is dangerous', 'this is dangerous ']) {
				await box.fill(wrong);
				await expect(approve).toBeDisabled();
			}
			await box.fill('this is dangerous');
			await approve.click();
			await expect
				.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/rpc/approve_firmware')?.body)
				.toEqual({
					release: 'rel1',
					expected_sha256: sha256,
					acknowledgement: 'this is dangerous'
				});
		});

	test('an admin approves a Bluetooth connection the door asks about', async ({ page, api }) => {
		api.bluetoothRequest = true;
		await page.goto('/os');
		const prompt = page.getByRole('dialog', { name: 'Bluetooth connection' });
		await expect(prompt).toContainText('AA:BB:CC:DD:EE:FF');
		await prompt.getByRole('button', { name: 'Approve' }).click();
		await expect(prompt).toBeHidden();
		expect(api.broadcasts.find((b) => b.event === 'bt_approve')).toMatchObject({
			topic: 'realtime:door:front',
			payload: { id: 'req1', ts: expect.any(Number) }
		});
	});

	test('force open is broadcast to the door, confirmed and logged as the admin', async ({
		page,
		api
	}) => {
		await page.goto('/os');
		await page.getByRole('button', { name: 'REMOTE UNLOCK' }).locator('visible=true').click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: 'Unlock', exact: true }).click();
		await expect(dialog.getByRole('status').filter({ hasText: 'Door unlocked' })).toBeVisible();
		await expect(dialog.getByRole('status')).toContainText('Recorded under your name');
		await expect(dialog.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
		const steps = dialog.getByRole('group');
		await steps.getByText('Steps').click();
		await expect(steps).toContainText('force_open_ack');
		await expect(steps).toContainText('Entry recorded under your name');
		expect(api.broadcasts).toHaveLength(1);
		expect(api.broadcasts[0]).toMatchObject({
			topic: 'realtime:door:front',
			event: 'force_open',
			payload: { id: expect.any(String), ts: expect.any(Number) }
		});
		const log = api.bodies.find((b) => b.call === 'POST /rest/v1/rpc/log_web_open')?.body;
		expect(log).toMatchObject({
			door: 'front',
			command_id: api.broadcasts[0].payload.id,
			latency_ms: expect.any(Number)
		});
		// Nothing is written to the doors table: a stored command could fire after an outage.
		expect(api.calls.filter((c) => c.startsWith('PATCH /rest/v1/doors'))).toEqual([]);
	});

	test('the door writes a key to a tag and the modal follows it', async ({ page, api }) => {
		await page.goto(`/os/keys/${KEY_IDS.first}`);
		await page.getByRole('button', { name: 'Write at door' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: 'Start writer mode' }).click();
		await expect(dialog.getByText('Hold the tag to the reader')).toBeVisible();
		await expect(dialog.getByText('Writing. Keep it still')).toBeVisible();
		await expect(dialog.getByText('Key written')).toBeVisible();
		const sent = api.broadcasts.find((b) => b.event === 'write_card');
		expect(sent?.payload).toMatchObject({
			id: expect.any(String),
			token: KEYS[0].jwt
		});
		await dialog.getByRole('button', { name: 'DONE' }).click();
		await expect(dialog).toBeHidden();
	});

	test('the door scans a tag and fills in its serial number', async ({ page, api }) => {
		await page.goto('/os/keys/create');
		await page.getByRole('button', { name: 'Scan at door' }).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: 'START SCANNING' }).click();
		await expect(dialog.getByText('Tag read', { exact: true })).toBeVisible();
		expect(api.broadcasts.some((b) => b.event === 'scan_card')).toBe(true);
		expect(api.broadcasts.some((b) => b.event === 'write_card')).toBe(false);
		await dialog.getByRole('button', { name: 'DONE' }).click();
		await expect(page.getByLabel('Tag S/N')).toHaveValue('04:aa:bb:cc:dd:ee:ff');
	});

	test('force open reports an offline door instead of pretending', async ({ page, api }) => {
		api.doorAnswers = false;
		await page.goto('/os');
		await page.getByRole('button', { name: 'REMOTE UNLOCK' }).locator('visible=true').click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('button', { name: 'Unlock', exact: true }).click();
		await expect(dialog.getByRole('alert').filter({ hasText: 'did not answer' })).toBeVisible({
			timeout: 15_000
		});
		// Nothing was logged, and the user can try again.
		expect(api.calls).not.toContain('POST /rest/v1/rpc/log_web_open');
		await expect(dialog.getByRole('button', { name: 'TRY AGAIN' })).toBeEnabled();
	});

	test('settings changes the email and signs out everywhere', async ({ page, api }) => {
		await page.goto('/os');
		await page.getByRole('button', { name: 'Settings' }).locator('visible=true').click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('tab', { name: 'Security' }).click();
		await dialog.getByLabel('Email').fill('new@example.test');
		await dialog.getByRole('button', { name: 'Update' }).click();
		await expect(dialog.getByText('Confirmation sent to new@example.test')).toBeVisible();
		const update = api.bodies.find((b) => b.call === 'PUT /auth/v1/user')?.body;
		expect(update).toMatchObject({ email: 'new@example.test' });

		await dialog.getByRole('tab', { name: 'Sessions' }).click();
		await dialog.getByRole('button', { name: 'Sign out all' }).click();
		await expect(page).toHaveURL(/\/login$/);
		expect(api.calls).toContain('POST /auth/v1/logout');
	});

	test('log out returns to the sign-in page', async ({ page, api }) => {
		await page.goto('/os');
		// Retry the click: under load it can land before the page has hydrated.
		const logOut = page.getByRole('dialog').getByRole('button', { name: 'Log out' });
		await expect(async () => {
			await page.getByRole('button', { name: 'Settings' }).click({ timeout: 1000 });
			await expect(logOut).toBeVisible({ timeout: 1000 });
		}).toPass();
		await logOut.click();
		await expect(page).toHaveURL(/\/login$/);
		expect(api.calls).toContain('POST /auth/v1/logout');
	});

	test('a key holder adds an event', async ({ page, api }) => {
		await page.goto('/os/events');
		await expect(page.getByText('Soldering night')).toBeVisible();
		await page.getByRole('button', { name: '+ Add an event' }).click();
		await page.getByLabel('Title').fill('Open day');
		await page.getByRole('button', { name: 'Add event', exact: true }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/events')?.body)
			.toMatchObject([
				{
					title: 'Open day',
					private: false,
					series_id: null,
					location: 'lab',
					link: null,
					image_path: null,
					// The fixed clock is 12:00 UTC: the next full hour, for two hours.
					starts_at: '2026-03-01T13:00:00.000Z',
					ends_at: '2026-03-01T15:00:00.000Z'
				}
			]);
	});

	test('an event somewhere else is saved with its place name', async ({ page, api }) => {
		await page.goto('/os/events');
		await page.getByRole('button', { name: '+ Add an event' }).click();
		await page.getByLabel('Title').fill('Beach cleanup bots');
		await page.getByRole('radio', { name: 'Somewhere else' }).check();
		await page.getByLabel('Place name').fill('Heraklion Port');
		await page.getByRole('button', { name: 'Add event', exact: true }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/events')?.body)
			.toMatchObject([{ location: 'place', place: 'Heraklion Port', link: null }]);
		await expect(page.getByRole('dialog')).toBeHidden();
	});

	test('a private weekly event is added as one row per date', async ({ page, api }) => {
		await page.goto('/os/events');
		await page.getByRole('button', { name: '+ Add an event' }).click();
		await page.getByLabel('Title').fill('Open lab');
		await page.getByLabel('Repeats').selectOption({ label: 'Every week' });
		const until = page.locator('.date-time-field input').nth(2);
		await until.fill('2026-03-22');
		await until.blur();
		await expect(page.getByText('4 dates')).toBeVisible();
		await page.getByRole('radio', { name: 'Key holders only' }).check();
		await page.getByRole('button', { name: 'Add event', exact: true }).click();
		await expect
			.poll(() => api.bodies.find((b) => b.call === 'POST /rest/v1/events')?.body)
			.toHaveLength(4);
		const rows = api.bodies.find((b) => b.call === 'POST /rest/v1/events')!.body as Record<
			string,
			unknown
		>[];
		expect(new Set(rows.map((r) => r.series_id)).size).toBe(1);
		expect(rows[0].series_id).toMatch(/^[0-9a-f-]{36}$/);
		expect(rows.every((r) => r.private === true && r.title === 'Open lab')).toBe(true);
		expect(rows.map((r) => (r.starts_at as string).slice(0, 10))).toEqual([
			'2026-03-01',
			'2026-03-08',
			'2026-03-15',
			'2026-03-22'
		]);
	});

	test('already signed in: the sign-in page redirects home', async ({ page }) => {
		await page.goto('/login');
		await expect(page).toHaveURL(/\/os$/);
	});
});

test.describe('signed out', () => {
	test.use({ signedIn: false });

	test('the homepage points to the next event and shows it in the calendar', async ({ page }) => {
		await page.goto('/');
		const chip = page.getByRole('button', { name: /Soldering night · in 2 days/ });
		await expect(chip).toBeVisible();
		await chip.click();
		const sheet = page.getByRole('dialog');
		await expect(sheet.getByText('Bring a board.')).toBeVisible();
		await expect(sheet.getByRole('link', { name: 'On Discord' })).toHaveAttribute(
			'href',
			'https://discord.com/events/736565100399296583/1300000000000000001'
		);
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			sheet.getByRole('button', { name: 'Add to calendar' }).click()
		]);
		const ics = await (await download.createReadStream()).toArray();
		expect(Buffer.concat(ics).toString()).toContain('SUMMARY:Soldering night');
		await sheet.getByRole('button', { name: 'Close' }).click();
		await expect(sheet).toBeHidden();

		// The day in the month grid opens the same sheet, headed with the date.
		const calendar = page.locator('#events');
		// Its corner: the middle of a day is its event's chip, which opens just that event.
		await calendar
			.getByRole('button', { name: /3 March.*1 event/ })
			.click({ position: { x: 6, y: 6 } });
		await expect(page.getByRole('dialog', { name: /3 March/ })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();
		await expect(calendar.getByRole('link', { name: 'Subscribe' })).toHaveAttribute(
			'href',
			/^webcal:\/\/.*\/functions\/v1\/events-ics$/
		);

		const jsonLd = JSON.parse(
			(await page.locator('script[type="application/ld+json"]').textContent()) ?? ''
		);
		expect(jsonLd[0]).toMatchObject({ '@type': 'Event', name: 'Soldering night' });
	});

	test('protected pages redirect to sign-in', async ({ page }) => {
		await page.goto('/os/keys/create');
		await expect(page).toHaveURL(/\/login$/);
		await expect(page.getByText('SIGN IN').first()).toBeVisible();
	});

	test('wrong password shows the error and stays', async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel('Email').fill('tester@example.test');
		await page.getByLabel('Password', { exact: true }).fill('nope');
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page.getByText('Invalid login credentials')).toBeVisible();
		await expect(page).toHaveURL(/\/login$/);
	});

	test('admin signs in', async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel('Email').fill('tester@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/os$/);
		await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
	});

	test('a member lands on their keys and gets no admin controls', async ({ page }) => {
		await page.goto('/login');
		await page.getByLabel('Email').fill('nobody@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/os\/keys$/);
		await expect(page.getByRole('heading', { name: 'My keys' })).toBeVisible();
		await expect(page.getByText('Issue key')).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'REMOTE UNLOCK' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: /^Door / })).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'Firmware' })).toHaveCount(0);
		await page.goto('/os/keys/create');
		await expect(page).toHaveURL(/\/os\/keys$/);
		await page.goto('/os/firmware');
		await expect(page).toHaveURL(/\/os\/keys$/);
		await page.goto(`/os/firmware/11111111-1111-4111-8111-111111111111?sha256=${'a'.repeat(64)}`);
		await expect(page.getByRole('status')).toContainText('Contact an admin');
		await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
		await page.goto(
			`/os/firmware/authorize?port=49152&state=abcdefghijklmnop&challenge=${'a'.repeat(43)}`
		);
		await expect(page.getByRole('alert')).toContainText('Only admins and members');
		await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0);
	});

	test('a member with a key and no 2FA is prompted once per sign-in', async ({ page }) => {
		await page.route('**/rest/v1/rpc/security_status', (route) =>
			route.fulfill({ json: { has_factor: false, required: true, suspends_at: null } })
		);
		await page.goto('/login');
		await page.getByLabel('Email').fill('nobody@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/os\/keys$/);
		const prompt = page.getByRole('dialog', { name: 'Protect your key with 2FA' });
		await expect(prompt).toBeVisible();
		await prompt.getByRole('button', { name: 'Later' }).click();
		await expect(prompt).toBeHidden();
		await page.reload();
		await expect(page.getByRole('heading', { name: 'My keys' })).toBeVisible();
		await expect(prompt).toBeHidden();
	});

	test('refusing the passkey asks for the password, then an emailed code', async ({
		page,
		api
	}) => {
		await page.addInitScript(() => {
			navigator.credentials.get = () =>
				Promise.reject(new DOMException('Refused', 'NotAllowedError'));
		});
		await page.route('**/auth/v1/passkeys/authentication/options', (route) =>
			route.fulfill({
				json: {
					challenge_id: 'challenge',
					options: { challenge: 'AAAA', rpId: 'localhost', allowCredentials: [] }
				}
			})
		);
		let confirmed = false;
		await page.route('**/rest/v1/rpc/security_status', (route) =>
			route.fulfill({
				json: { has_factor: true, required: false, needs_email_code: !confirmed }
			})
		);
		await page.route('**/functions/v1/confirm-email-code', (route) => {
			const wrong = route.request().postDataJSON().code !== '123456';
			confirmed = !wrong;
			return route.fulfill(
				wrong
					? { status: 400, json: { error: 'That code is wrong or has expired' } }
					: { json: { verified: true } }
			);
		});
		await page.goto('/login');
		await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
		await expect(page.getByText('Refused')).toBeVisible();
		await page.getByLabel('Email').fill('passkey@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();

		await expect(page).toHaveURL(/\/verify$/);
		await expect(page.getByText('We emailed it to')).toBeVisible();
		await expect.poll(() => api.calls).toContain('POST /auth/v1/otp');
		const otp = api.bodies.find((b) => b.call === 'POST /auth/v1/otp')?.body;
		expect(otp).toMatchObject({ create_user: false });

		await page.getByLabel('Verification code').fill('000000');
		await page.getByRole('button', { name: 'Verify' }).click();
		await expect(page.getByText('That code is wrong or has expired')).toBeVisible();
		await page.getByLabel('Verification code').fill('123456');
		await page.getByRole('button', { name: 'Verify' }).click();
		await expect(page).not.toHaveURL(/\/verify$/);
	});

	test('after the grace period a member must register a factor', async ({ page }) => {
		await page.route('**/rest/v1/rpc/security_status', (route) =>
			route.fulfill({
				json: { has_factor: false, required: true, enforced: true, suspends_at: null }
			})
		);
		await page.goto('/login');
		await page.getByLabel('Email').fill('nobody@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/security$/);
		await expect(page.getByRole('dialog', { name: 'Protect your key with 2FA' })).toHaveCount(0);
	});

	test('a session from an email link goes back to the password', async ({ page, api }) => {
		await page.route('**/rest/v1/rpc/security_status', (route) =>
			route.fulfill({ json: { has_factor: true, required: false, needs_email_code: true } })
		);
		await page.goto('/login');
		await page.getByLabel('Email').fill('linked@example.test');
		await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await expect(page).toHaveURL(/\/login\?password=required$/);
		await expect(page.getByText('Sign in with your password to finish.')).toBeVisible();
		expect(api.calls).not.toContain('POST /auth/v1/otp');
	});

	test('forgot password sends a reset link', async ({ page, api }) => {
		await page.goto('/login');
		await page.getByLabel('Email').fill('tester@example.test');
		await page.getByRole('button', { name: 'Forgot password?' }).click();
		await page.getByLabel('Email').fill('tester@example.test');
		await page.getByRole('button', { name: 'Send reset link' }).click();
		await expect(page.getByText('reset link is on its way')).toBeVisible();
		expect(api.calls).toContain('POST /auth/v1/recover');
	});

	test('the wizard asks the questions first, then creates the account', async ({ page, api }) => {
		await page.goto('/onboarding');
		const next = page.getByRole('button', { name: 'Συνέχεια' });
		await page.getByLabel('Όνομα').fill('Νέα');
		await page.getByLabel('Επώνυμο').fill('Μέλος');
		await next.click();
		await page.getByRole('radio', { name: 'Όχι' }).check();
		await next.click();
		await page.getByRole('radio', { name: 'Newsletter' }).check();
		await next.click();
		await page.getByRole('radio', { name: 'Ναι' }).check();
		await next.click();

		await page.getByLabel('Email').fill('new@example.test');
		await page.getByLabel('Κωδικός', { exact: true }).fill('weak');
		await page.getByLabel('Επιβεβαίωση κωδικού').fill('weak');
		await page.getByRole('button', { name: 'Δημιουργία λογαριασμού' }).click();
		await expect(page.getByText('δεν καλύπτει όλες')).toBeVisible();
		expect(api.calls).not.toContain('POST /auth/v1/signup');

		await page.getByLabel('Κωδικός', { exact: true }).fill('Str0ng-Passw0rd!');
		await page.getByLabel('Επιβεβαίωση κωδικού').fill('Str0ng-Passw0rd!');
		await page.getByRole('button', { name: 'Δημιουργία λογαριασμού' }).click();
		await expect(page.getByText('Έλεγξε το email σου')).toBeVisible();
		const signup = api.bodies.find((b) => b.call === 'POST /auth/v1/signup')?.body as Record<
			string,
			any
		>;
		expect(signup.data.onboarding.referral_source).toBe('newsletter');
	});

	test('reset page without a session says the link is invalid', async ({ page }) => {
		await page.goto('/reset-password');
		await expect(page.getByText('invalid or has already been used')).toBeVisible();
	});
});

test.describe('reset link opened (session present)', () => {
	test('sets the new password and goes home', async ({ page, api }) => {
		await page.goto('/reset-password');
		await page.getByLabel('New password').fill('A-brand-new-passw0rd');
		await page.getByLabel('Confirm password').fill('A-brand-new-passw0rd');
		await page.getByRole('button', { name: 'Save password' }).click();
		await expect(page).toHaveURL(/\/os$/);
		const update = api.bodies.find((b) => b.call === 'PUT /auth/v1/user')?.body;
		expect(update).toMatchObject({ password: 'A-brand-new-passw0rd' });
	});

	test('a recovery link that lands on the Site URL still opens the form', async ({ page }) => {
		await page.goto(
			'/#access_token=x&refresh_token=y&expires_in=3600&token_type=bearer&type=recovery'
		);
		await expect(page).toHaveURL(/\/reset-password/);
		await expect(page.getByRole('heading', { name: 'New password' })).toBeVisible();
	});
});

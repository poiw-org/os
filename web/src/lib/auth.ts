import { t } from '#lib/i18n.svelte.ts';
import { supabase } from '#lib/supabase.ts';
import type { CurrentUser } from '#lib/types.ts';

/**
 * The signed-in user, or null when signed out. This only drives the UI: row-level security and
 * the edge functions enforce access.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
	const {
		data: { session }
	} = await supabase.auth.getSession();
	if (!session) return null;

	const { data: admin, error } = await supabase
		.from('admins')
		.select('user_id')
		.eq('user_id', session.user.id)
		.maybeSingle();
	if (error) throw error;
	const isAdmin = Boolean(admin);

	const { data: canUnlock } = isAdmin ? { data: true } : await supabase.rpc('can_unlock');

	const { data: profile } = await supabase
		.from('profiles')
		.select('nickname, onboarded_at, first_name, last_name')
		.eq('id', session.user.id)
		.maybeSingle();

	const [{ data: security }, { data: assurance }] = await Promise.all([
		supabase.rpc('security_status'),
		// Throws on a malformed token (a tampered link); the API rejects that session anyway.
		supabase.auth.mfa.getAuthenticatorAssuranceLevel().catch(() => ({ data: null }))
	]);
	const {
		has_factor: hasSecondFactor = false,
		required: secondFactorRequired = false,
		enforced = false,
		needs_email_code: needsEmailCode = false,
		suspends_at: suspendsAt
	} = (security ?? {}) as {
		has_factor?: boolean;
		required?: boolean;
		enforced?: boolean;
		needs_email_code?: boolean;
		suspends_at?: string | null;
	};
	// A passkey sign-in stays aal1 in Supabase but needs no code on top.
	const usedMethod = (method: string) =>
		assurance?.currentAuthenticationMethods.some(
			(entry) => (typeof entry === 'string' ? entry : entry.method) === method
		);
	const usedPasskey = usedMethod('passkey');

	const email = session.user.email ?? '';
	return {
		id: session.user.id,
		email,
		nickname: profile?.nickname ?? email,
		isAdmin,
		fullName: profile?.onboarded_at
			? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim()
			: '',
		onboarded: Boolean(profile?.onboarded_at),
		hasSecondFactor,
		secondFactorRequired,
		secondFactorEnforced: enforced || (isAdmin && secondFactorRequired),
		keysSuspendAt: suspendsAt ? new Date(suspendsAt) : undefined,
		needsCode: assurance?.currentLevel === 'aal1' && assurance.nextLevel === 'aal2' && !usedPasskey,
		needsEmailCode,
		usedPassword: Boolean(usedMethod('password')),
		canUnlock: Boolean(canUnlock),
		pendingEmail: session.user.new_email,
		createdAt: new Date(session.user.created_at),
		lastSignInAt: session.user.last_sign_in_at ? new Date(session.user.last_sign_in_at) : undefined
	};
}

// Remembers the sign-in the 2FA prompt was closed for, so the next sign-in shows it again.
const PROMPT_KEY = 'second-factor-prompt-dismissed';
const signInStamp = (user: CurrentUser) => user.lastSignInAt?.toISOString() ?? '';

export function secondFactorPromptDismissed(user: CurrentUser) {
	try {
		return localStorage.getItem(PROMPT_KEY) === signInStamp(user);
	} catch {
		return false;
	}
}

export function dismissSecondFactorPrompt(user: CurrentUser) {
	try {
		localStorage.setItem(PROMPT_KEY, signInStamp(user));
	} catch {
		// Without storage the prompt simply comes back on the next page load.
	}
}

// An app's sign-in request that had to wait for the user to sign in, verify or set up 2FA first.
// Kept per tab, and only as long as Supabase keeps the request open.
const RETURN_KEY = 'oauth-return';
const RETURN_MS = 10 * 60_000;

export function rememberReturn(path: string) {
	try {
		sessionStorage.setItem(RETURN_KEY, JSON.stringify({ path, at: Date.now() }));
	} catch {
		// Without storage the user lands in the OS and the app has to start its sign-in again.
	}
}

/** The waiting path, if there is one still open. */
export function pendingReturn(): string | undefined {
	try {
		const { path, at } = JSON.parse(sessionStorage.getItem(RETURN_KEY) ?? 'null') ?? {};
		// Only ever a path on this site, never somewhere a stored value could point elsewhere.
		if (typeof path === 'string' && path.startsWith('/oauth/') && Date.now() - at < RETURN_MS)
			return path;
	} catch {
		// Nothing usable stored.
	}
	return undefined;
}

/** The waiting path, once: reading it forgets it. */
export function takeReturn(): string | undefined {
	const path = pendingReturn();
	try {
		sessionStorage.removeItem(RETURN_KEY);
	} catch {
		// Nothing stored to forget.
	}
	return path;
}

/** True when the app is lab-access only and this user lacks the role (the `oidc` function enforces it too). */
export async function labAccessRefused(clientId: string, userId: string) {
	const [app, role] = await Promise.all([
		supabase.from('lab_access_apps').select('client_id').eq('client_id', clientId),
		supabase.from('user_roles').select('role').eq('user_id', userId).eq('role', 'lab-access')
	]);
	return !!app.data?.length && !role.data?.length;
}

/**
 * An app's sign-in request. Supabase skips the consent screen for an app the user allowed before, so
 * first forget any such approval of a lab-only app this user may not use (now, or any more): the
 * request then comes back pending and the lab-access check denies it here, instead of the user being
 * sent on to an app whose token request Supabase refuses.
 */
export async function authorizationDetails(authorizationId: string) {
	const userId = (await supabase.auth.getSession()).data.session?.user.id;
	const { data: grants } = await supabase.auth.oauth.listGrants();
	if (userId)
		for (const { client } of grants ?? [])
			if (await labAccessRefused(client.id, userId))
				await supabase.auth.oauth.revokeGrant({ clientId: client.id });
	return supabase.auth.oauth.getAuthorizationDetails(authorizationId);
}

/** Denies an app's sign-in request outright; resolves to where the app expects to hear "no", if anywhere. */
export async function denyAuthorization(authorizationId: string) {
	const { data } = await supabase.auth.oauth.denyAuthorization(authorizationId, {
		skipBrowserRedirect: true
	});
	return data?.redirect_url;
}

export async function signIn(email: string, password: string) {
	const { error } = await supabase.auth.signInWithPassword({ email, password });
	if (error) throw error;
}

/** WebAuthn sign-in with a passkey the user registered from the settings modal. */
export async function signInWithPasskey() {
	const { error } = await supabase.auth.signInWithPasskey();
	if (error) throw error;
}

/** Emails the code for the second step of a password sign-in; never creates an account. */
export async function sendEmailCode(email: string) {
	const { error } = await supabase.auth.signInWithOtp({
		email,
		options: { shouldCreateUser: false }
	});
	if (error) throw error;
}

export async function confirmEmailCode(code: string) {
	const { error } = await supabase.functions.invoke('confirm-email-code', { body: { code } });
	if (!error) return;
	const reason = await (error as { context?: Response }).context?.json().catch(() => null);
	throw new Error(reason?.error ?? t('Could not verify the code.'));
}

export const passkeysSupported = () =>
	typeof window !== 'undefined' && 'PublicKeyCredential' in window;

export async function registerPasskey() {
	const { error } = await supabase.auth.registerPasskey();
	if (error) throw error;
	await restoreKeys();
}

/** A suspended member gets their keys back the moment they register a factor. */
async function restoreKeys() {
	const { error } = await supabase.rpc('restore_my_keys');
	if (error) throw error;
}

export async function listTotpFactors() {
	const { data, error } = await supabase.auth.mfa.listFactors();
	if (error) throw error;
	return data.totp;
}

/** Starts authenticator enrollment, clearing any attempt that was abandoned before its code. */
export async function beginTotp() {
	const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
	if (listError) throw listError;
	for (const factor of factors.all.filter((f) => f.status === 'unverified')) {
		const { error } = await supabase.auth.mfa.unenroll({ factorId: factor.id });
		if (error) throw error;
	}
	const { data, error } = await supabase.auth.mfa.enroll({
		factorType: 'totp',
		friendlyName: 'Authenticator'
	});
	if (error) throw error;
	return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

export async function confirmTotp(factorId: string, code: string) {
	const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
	if (error) throw error;
	await restoreKeys();
}

export async function removeTotp(factorId: string) {
	const { error } = await supabase.auth.mfa.unenroll({ factorId });
	if (error) throw error;
}

/** The second step of a password sign-in. */
export async function verifyTotp(code: string) {
	const [factor] = await listTotpFactors();
	if (!factor) throw new Error(t('No authenticator is registered.'));
	const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
	if (error) throw error;
}

export async function listPasskeys() {
	const { data, error } = await supabase.auth.passkey.list();
	if (error) throw error;
	return data;
}

export async function deletePasskey(passkeyId: string) {
	const { error } = await supabase.auth.passkey.delete({ passkeyId });
	if (error) throw error;
}

/**
 * Creates an account with the questionnaire answers, which the database stores with the new profile.
 * Returns true when Supabase signed it in right away, false when it first waits for the email
 * confirmation.
 */
export async function signUp(email: string, password: string, a: OnboardingAnswers) {
	const { data, error } = await supabase.auth.signUp({
		email,
		password,
		options: {
			emailRedirectTo: `${window.location.origin}/security`,
			data: {
				onboarding: {
					first_name: a.firstName,
					last_name: a.lastName,
					studies: a.studies,
					department: a.studies ? a.department : null,
					referral_source: a.referralSource,
					diy_familiar: a.diyFamiliar
				}
			}
		}
	});
	if (error) throw error;
	// With email confirmation on, Supabase hides a taken address behind a user with no identities.
	if (data.user?.identities?.length === 0)
		throw new Error(t('An account with this email already exists.'));
	return Boolean(data.session);
}

/** `everywhere` also revokes the sessions on the user's other devices. */
/** The apps this user let sign them in through the OAuth server. */
export async function listConnectedApps() {
	const { data, error } = await supabase.auth.oauth.listGrants();
	if (error) throw error;
	return data;
}

/** Ends the app's sessions; it has to ask again to sign this user in. */
export async function disconnectApp(clientId: string) {
	const { error } = await supabase.auth.oauth.revokeGrant({ clientId });
	if (error) throw error;
}

export async function signOut(everywhere = false) {
	await supabase.auth.signOut({ scope: everywhere ? 'global' : 'local' });
}

/** Supabase mails a confirmation link; the address changes once it is opened. */
export async function setEmail(email: string) {
	const { error } = await supabase.auth.updateUser(
		{ email },
		{ emailRedirectTo: `${window.location.origin}/` }
	);
	if (error) throw error;
}

export async function sendPasswordReset(email: string) {
	const { error } = await supabase.auth.resetPasswordForEmail(email, {
		redirectTo: `${window.location.origin}/reset-password`
	});
	if (error) throw error;
}

export async function hasSession() {
	const {
		data: { session }
	} = await supabase.auth.getSession();
	return Boolean(session);
}

export async function setPassword(password: string) {
	const { error } = await supabase.auth.updateUser({ password });
	if (error) throw error;
}

export async function setNickname(userId: string, nickname: string) {
	const { error } = await supabase.from('profiles').update({ nickname }).eq('id', userId);
	if (error) throw error;
}

/** Stored instead of asking members who had an account before the questionnaire existed. */
export const EXISTING_MEMBER_SOURCE = 'existing member before questionaire';

export type OnboardingAnswers = {
	firstName: string;
	lastName: string;
	studies: boolean;
	department: string;
	referralSource:
		'friend' | 'welcome_day' | 'newsletter' | 'campaign' | typeof EXISTING_MEMBER_SOURCE;
	diyFamiliar: boolean;
};

/** Saves the answers and marks the profile onboarded; the database rejects incomplete ones. */
export async function completeOnboarding(userId: string, a: OnboardingAnswers) {
	const { error } = await supabase
		.from('profiles')
		.update({
			first_name: a.firstName.trim(),
			last_name: a.lastName.trim(),
			studies: a.studies,
			department: a.studies ? a.department.trim() : null,
			referral_source: a.referralSource,
			diy_familiar: a.diyFamiliar,
			onboarded_at: new Date().toISOString()
		})
		.eq('id', userId);
	if (error) throw error;
}

import { error } from '@sveltejs/kit';

// Development only: a stand-in for the consent screen, to watch the way out to an app.
export const prerender = false;
export const load = () => {
	if (!import.meta.env.DEV) error(404);
};

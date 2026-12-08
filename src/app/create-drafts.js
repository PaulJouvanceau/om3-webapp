/*
 * The drafts of the objects being created (CreateObjectPage), kept in the storage of
 * the tab (sessionStorage) for a reload or the Back button to find them again: the
 * configuration of an object copied with its secrets in clear among them. Named here,
 * for a sign-out to forget every one of them (forgetSession).
 */

const PREFIX = "om3-webapp.create.";

/** Where the draft `id` is kept. */
export const createDraftKey = (id) => `${PREFIX}${id}`;

/** Where the page the draft `id` was opened from is kept: Cancel goes back there. */
export const createFromKey = (id) => `${PREFIX}${id}.from`;

/** Forgets every draft of a creation kept in the tab, and where each was opened from. */
export function clearCreateDrafts() {
    try {
        const keys = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key?.startsWith(PREFIX)) keys.push(key);
        }
        keys.forEach((key) => sessionStorage.removeItem(key));
    } catch {
        // No storage: nothing kept.
    }
}

/**
 * The page left (pagehide): `leave` called, before the browser cuts the streams it
 * has open. A stream it cuts says "network error", logged as a failure; closed by
 * us first, it says nothing. Back from the back-forward cache (pageshow, persisted):
 * `back` called, to open them again. Returns the function that stops listening.
 */
export const onPageLeave = (leave, back) => {
    if (typeof window === "undefined") return () => {};
    const onHide = () => leave();
    const onShow = (event) => {
        if (event.persisted) back();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
        window.removeEventListener("pagehide", onHide);
        window.removeEventListener("pageshow", onShow);
    };
};

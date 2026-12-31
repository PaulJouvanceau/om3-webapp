import React, {useEffect, useCallback, lazy, Suspense, useRef} from "react";
import {Routes, Route, Navigate, useNavigate, useLocation, useParams} from "react-router-dom";
import {useTranslation} from "react-i18next";
import OidcCallback from "./OidcCallback";
import SilentRenew from "./SilentRenew.jsx";
import AuthChoice from "./AuthChoice.jsx";
import Login from "./Login.jsx";
import '../styles/main.css';
import NavBar from './NavBar';
import {Sidebar, menuAlert, useSidebarOpen} from './Sidebar';
import {NARROW_QUERY, useMediaQuery} from '../ui/lib/media';
import {MenuStateFeed, useAssistantStatus, useMenuAlerts} from '../hooks/useSidebarAlerts';
import {AiChatProvider} from '../context/AiChatProvider.jsx';
import useAddressPrompt from '../hooks/useAddressPrompt.js';
import AiDock from './AiDock.jsx';
import {OidcProvider, useOidc} from "../context/OidcAuthContext.tsx";
import {
    AuthProvider,
    useAuth,
    useAuthDispatch,
    SetAccessToken,
    SetAuthChoice,
    Login as LoginAction,
    Logout
} from "../context/AuthProvider";
import oidcConfiguration from "../config/oidcConfiguration.js";
import useAuthInfo from "../hooks/AuthInfo.jsx";
import logger from "../utils/logger.js";
import {prepareForNavigation} from "../eventSourceManager";
import {setSessionRenewer} from "../services/auth-fetch.js";
import {isRenewalRefused} from "../context/serialRenewal";
import {PeekPanel} from "./PeekPanel";
import {ErrorBoundary} from "../app/ErrorBoundary";
import {PanelReopenKey} from "../app/PanelReopenKey";
import {PanelNavTracker} from "../app/panel-nav";
import {ShortcutsHelp} from "../app/ShortcutsHelp";
import {PageIntro} from "./PageIntro";
import {useShortcut} from "../ui/lib/shortcuts";

import {decodeToken as decodeTokenFromLogin, hasRefreshToken, refreshToken as doRefreshToken} from "./Login.jsx";
import {Spinner} from "../ui/components/Spinner";
import {rememberReturn} from "../app/after-login";

// Lazy load components for code splitting
const NodesTable = lazy(() => import("./NodesTable"));
const Objects = lazy(() => import("./Objects"));
const CreateObjectPage = lazy(() => import("./CreateObjectPage"));
const Namespaces = lazy(() => import("./Namespaces"));
const Heartbeats = lazy(() => import("./Heartbeats"));
const Pools = lazy(() => import("./Pools"));
const Stores = lazy(() => import("./Stores"));
const Arrays = lazy(() => import("./Arrays"));
const ClusterView = lazy(() => import("./ClusterView"));
const Resources = lazy(() => import("./Resources"));
const Instances = lazy(() => import("./Instances"));
const Network = lazy(() => import("./Network"));
const WhoAmI = lazy(() => import("./WhoAmI"));
const Glossary = lazy(() => import("./Glossary"));
const About = lazy(() => import("./About"));
const Relay = lazy(() => import("./HeartbeatRelays"));
const TokenPage = lazy(() => import("./TokenPage"));

/*
 * The records had pages of their own; they open in a panel over their list now, as
 * in oc3 (`panel-search.ts`). The old addresses, bookmarked or shared, lead there.
 */
const ObjectRedirect = () => {
    const {objectName} = useParams();
    return <Navigate to={`/objects?${new URLSearchParams({sel: decodeURIComponent(objectName)})}`} replace/>;
};

const NetworkRedirect = () => {
    const {networkName} = useParams();
    return <Navigate to={`/network?${new URLSearchParams({sel: networkName})}`} replace/>;
};

/** An old page become a tab of the Objects page: there, its filter kept. */
const ObjectsTab = ({list}) => {
    const {search} = useLocation();
    const params = new URLSearchParams(search);
    params.set("list", list);
    return <Navigate to={`/objects?${params}`} replace/>;
};

/**
 * The Objects page; its former namespaces tab is the Namespaces view now: a link
 * to it lands there, the namespace open in it kept.
 */
const ObjectsRoute = () => {
    const {search} = useLocation();
    const params = new URLSearchParams(search);
    if (params.get("list") !== "namespaces") return <Objects/>;
    params.delete("list");
    const query = params.toString();
    return <Navigate to={`/namespaces${query ? `?${query}` : ""}`} replace/>;
};

// An instance is a column of the status board of its object.
const InstanceRedirect = () => {
    const {objectName} = useParams();
    return <Navigate to={`/objects?${new URLSearchParams({sel: decodeURIComponent(objectName)})}`} replace/>;
};
const AiChat = lazy(() => import("./AiChat"));

/** The page of the assistant, with the question its address opens it with. */
const AiRoute = () => {
    useAddressPrompt();
    return <AiChat status={useAssistantStatus()}/>;
};

/** The docked assistant, the state of the cluster it reads its own: not the shell's to render again. */
const LiveAiDock = () => <AiDock status={useAssistantStatus()}/>;
const SessionPage = lazy(() => import("./SessionPage"));

// Loading component for Suspense fallback
const Loading = () => {
    const {t} = useTranslation();
    return (
        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%'}}>
            <div style={{fontSize: '1.125rem'}}>{t("nav.loading")}</div>
        </div>
    );
};

const isTokenValid = (token) => {
    if (!token) {
        logger.debug("No token found in localStorage");
        return false;
    }

    const payload = decodeTokenFromLogin(token);
    if (!payload || !payload.exp) {
        return false
    }

    const now = Date.now() / 1000;
    const expiration = payload.exp;
    const isValid = expiration > now;
    logger.debug(`Token validation: expires_at=${expiration}, now=${now}, valid=${isValid}`);
    return isValid;
};

// Component to handle OIDC initialization
const OidcInitializer = ({children, authInfo}) => {
    const location = useLocation();
    const {userManager, recreateUserManager, isInitialized} = useOidc();
    const authDispatch = useAuthDispatch();
    const auth = useAuth();
    const navigate = useNavigate();
    const [sessionReady, setSessionReady] = React.useState(false);
    // The OpenID session of the startup settled: its user read, renewed if expired, or none.
    const [oidcSettled, setOidcSettled] = React.useState(false);
    const resumeCheckTimer = useRef(null); // debounce timer

    // The navigate of the router changes with the location: kept in a ref, the
    // handlers stay the same functions, the ones registered on the UserManager.
    const navigateRef = useRef(navigate);
    navigateRef.current = navigate;

    const onUserRefreshed = useCallback((user) => {
        logger.info("User refreshed:", user.profile?.preferred_username, "expires_at:", user.expires_at);
        authDispatch?.({type: SetAccessToken, data: user.access_token});
        localStorage.setItem('authToken', user.access_token);
        localStorage.setItem('tokenExpiration', user.expires_at.toString());
    }, [authDispatch]);

    const endSession = useCallback((reason, error) => {
        logger.warn(`OpenID session ended (${reason}), redirecting to /auth-choice`, error ?? '');
        authDispatch?.({type: SetAccessToken, data: null});
        localStorage.removeItem('authToken');
        localStorage.removeItem('tokenExpiration');
        // The user the UserManager stores forgotten too: else the next sign-in, maybe
        // another's, finds it still valid and runs on with its token.
        userManager?.removeUser?.().catch((err) => logger.warn('removeUser failed:', err));
        navigateRef.current('/auth-choice', {replace: true});
    }, [authDispatch, userManager]);

    /*
     * Renews the access token with the refresh token. Only the provider refusing it
     * ends the session: a renewal not answered, the network down or the provider
     * slow, leaves it to the next attempt, the expiry, a 401 of the event streams,
     * the page coming back to the front. The renewals are one at a time
     * (serialRenewal): asked while another runs, this one shares its outcome; and
     * one tab at a time, the user another tab renewed meanwhile taken, no request sent.
     */
    const renewSession = useCallback((reason) => {
        if (!userManager) return Promise.resolve(null);
        return userManager.signinSilent().then((user) => {
            if (user && !user.expired) {
                logger.info(`Silent renew succeeded (${reason})`);
                onUserRefreshed(user);
                return user;
            }
            endSession(`${reason}, renewal gave no valid user`);
            return null;
        }).catch((error) => {
            if (isRenewalRefused(error)) {
                endSession(`${reason}, renewal refused`, error);
            } else {
                logger.warn(`Silent renew not answered (${reason}), session kept for the next attempt:`, error);
            }
            return null;
        });
    }, [userManager, onUserRefreshed, endSession]);

    // The library raises it on the expiry, and as soon as it loads a user already
    // expired, while the renewal of the startup runs: renewing shares that renewal.
    const handleTokenExpired = useCallback(() => {
        logger.warn('Access token expired, attempting silent renew');
        return renewSession('access token expired');
    }, [renewSession]);

    const handleSilentRenewError = useCallback((error) => {
        if (isRenewalRefused(error)) {
            endSession('automatic renewal refused', error);
        } else {
            logger.warn('Automatic silent renew not answered, session kept for the next attempt:', error);
        }
    }, [endSession]);

    const handleTokenExpiring = useCallback(() => {
        logger.debug('Access token is about to expire, attempting silent renew...');
    }, []);

    useEffect(() => {
        const init = async () => {
            const savedToken = localStorage.getItem('authToken');
            const savedAuthChoice = auth.authChoice || localStorage.getItem('authChoice');
            if (savedToken && savedAuthChoice === 'openid' && authInfo && !isInitialized) {
                logger.info("Initializing OIDC UserManager on app startup");
                try {
                    const config = await oidcConfiguration(authInfo);
                    recreateUserManager(config);
                    authDispatch?.({type: SetAuthChoice, data: 'openid'});
                    authDispatch?.({type: SetAccessToken, data: savedToken});
                } catch (error) {
                    logger.error("Failed to initialize OIDC on startup:", error);
                }
            }
        };
        init().catch((err) => logger.error("OIDC init error:", err));
    }, [authInfo, isInitialized, auth.authChoice, authDispatch, recreateUserManager]);

    useEffect(() => {
        if (!userManager || auth.authChoice !== 'openid') return undefined;
        logger.info("Setting up OIDC event listeners");
        const {events} = userManager;
        events.addUserLoaded(onUserRefreshed);
        events.addAccessTokenExpiring(handleTokenExpiring);
        events.addAccessTokenExpired(handleTokenExpired);
        events.addSilentRenewError(handleSilentRenewError);
        return () => {
            events.removeUserLoaded(onUserRefreshed);
            events.removeAccessTokenExpiring?.(handleTokenExpiring);
            events.removeAccessTokenExpired(handleTokenExpired);
            events.removeSilentRenewError(handleSilentRenewError);
        };
    }, [userManager, auth.authChoice, onUserRefreshed, handleTokenExpiring, handleTokenExpired, handleSilentRenewError]);

    /*
     * The saved session renewed, its token expired, before the views, the menu and the
     * record panel mount: none of their reads sent with it, refused (401) until renewed.
     * Back from /api/docs, or a tab reopened after a while.
     * - A password session, with its refresh token.
     * - An OpenID session, by its UserManager once built (the user it stores read, then
     *   renewed: oidcSettled). Held OIDC_HOLD_MS at most: a provider not answering
     *   leaves the page to its renewals as before, not waiting for good.
     */
    useEffect(() => {
        if (sessionReady) return undefined;
        const openPaths = [...AUTH_PATHS, '/auth-choice', '/auth-callback'];
        if (openPaths.includes(location.pathname)) {
            setSessionReady(true);
            return undefined;
        }

        const token = localStorage.getItem('authToken');
        const choice = auth.authChoice || localStorage.getItem('authChoice');
        const tokenExpiration = decodeTokenFromLogin(token)?.exp;
        if (!token || isTokenValid(token) || !tokenExpiration) {
            setSessionReady(true);
            return undefined;
        }

        if (choice === 'openid') {
            if (oidcSettled) {
                setSessionReady(true);
                return undefined;
            }
            const timer = setTimeout(() => {
                logger.warn('OpenID session not renewed in time at startup: the page shown, its renewals go on');
                setSessionReady(true);
            }, OIDC_HOLD_MS);
            return () => clearTimeout(timer);
        }

        let current = true;
        const ready = () => current && setSessionReady(true);
        if (hasRefreshToken()) {
            void Promise.resolve(doRefreshToken(authDispatch)).finally(ready);
        } else {
            ready();
        }
        return () => { current = false; };
    }, [auth.authChoice, authDispatch, location.pathname, oidcSettled, sessionReady]);

    // The user kept by the UserManager, once it is built: valid, the session goes on;
    // expired, it is renewed. Either way, or none, the startup settled: the page held for it shown.
    useEffect(() => {
        if (!userManager || auth.authChoice !== 'openid') return;
        const settled = () => setOidcSettled(true);
        userManager.getUser().then(user => {
            if (user && !user.expired) {
                logger.info("Found existing valid user:", user.profile?.preferred_username);
                onUserRefreshed(user);
                authDispatch?.({type: LoginAction, data: user.profile.preferred_username});
                settled();
            } else if (user && user.expired) {
                logger.debug("Found expired user, will attempt silent renew");
                renewSession('expired user on startup').then((renewed) => {
                    if (renewed?.profile) authDispatch?.({type: LoginAction, data: renewed.profile.preferred_username});
                }).finally(settled);
            } else {
                settled();
            }
        }).catch(err => {
            logger.error("Error getting user:", err);
            settled();
        });
        // On a new UserManager or a new choice only: not on every navigation.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userManager, auth.authChoice]);

    useEffect(() => {
        if (auth.authChoice) {
            localStorage.setItem('authChoice', auth.authChoice);
        }
    }, [auth.authChoice]);

    /*
     * A request or an event stream refused its token (401): the session renewed, once
     * for all of them (authFetch, renewSession), each then sent again, the streams
     * reopened, with the new token. Ended only when it cannot be: the OpenID provider
     * refusing (renewSession), or no refresh token to renew a password session with.
     * A renewal not answered keeps it, the next refusal asking again.
     */
    useEffect(() => setSessionRenewer(() => {
        if (localStorage.getItem('authChoice') === 'openid') {
            // Still being built: its startup renews.
            return userManager ? renewSession('request refused') : null;
        }
        if (hasRefreshToken()) return doRefreshToken(authDispatch);
        logger.warn('Request refused and no refresh token to renew the session: session ended');
        authDispatch?.({type: Logout});
        navigateRef.current('/auth-choice', {replace: true});
        return null;
    }), [userManager, renewSession, authDispatch]);

    useEffect(() => {
        const handleCheckAuthOnResume = () => {
            // The pages open without a session, signing in or not: nothing checked.
            if (OPEN_PATHS.includes(location.pathname)) {
                return;
            }
            // A page asked once (ProtectedRoute once), a console in it lasting past the
            // token it opened with: renewed if it can be, never left, its session kept.
            const stays = location.pathname.startsWith(ONCE_PATH);
            const leave = () => {
                if (!stays) navigate('/auth-choice', {replace: true});
            };
            try {
                const authChoice = localStorage.getItem('authChoice');
                const token = localStorage.getItem('authToken');
                if (authChoice === 'openid') {
                    if (!token) {
                        logger.warn('No OIDC token found on resume, redirecting to /auth-choice');
                        leave();
                    } else if (!isTokenValid(token)) {
                        if (userManager) {
                            logger.warn('OIDC token expired on resume, attempting silent renew');
                            void renewSession('resume');
                        } else {
                            // Still being built, the auth info and the provider
                            // configuration on their way: its startup renews.
                            logger.debug('OIDC token expired on resume, UserManager not ready yet, its startup renews');
                        }
                    }
                    return;
                }
                if (!isTokenValid(token) && hasRefreshToken()) {
                    // Expired while away: renewed with the refresh token, the session kept.
                    logger.info('Token expired on resume, renewing it with the refresh token');
                    void doRefreshToken(authDispatch);
                    return;
                }
                if (!isTokenValid(token) && !stays) {
                    logger.warn('Token invalid or expired on resume, redirecting to /auth-choice');
                    localStorage.removeItem('authToken');
                    localStorage.removeItem('tokenExpiration');
                    localStorage.removeItem('authChoice');
                    leave();
                }
            } catch (err) {
                logger.error('Error while checking auth on resume:', err);
            }
        };

        const debouncedCheck = () => {
            if (resumeCheckTimer.current) {
                clearTimeout(resumeCheckTimer.current);
            }
            resumeCheckTimer.current = setTimeout(handleCheckAuthOnResume, 500);
        };

        const visibilityHandler = () => {
            if (document.visibilityState === 'visible') {
                debouncedCheck();
            }
        };
        const focusHandler = () => {
            debouncedCheck();
        };

        document.addEventListener('visibilitychange', visibilityHandler);
        window.addEventListener('focus', focusHandler);

        return () => {
            document.removeEventListener('visibilitychange', visibilityHandler);
            window.removeEventListener('focus', focusHandler);
            if (resumeCheckTimer.current) {
                clearTimeout(resumeCheckTimer.current);
            }
        };
    }, [navigate, userManager, renewSession, location.pathname]);

    return React.cloneElement(children, {sessionReady});
};

/**
 * The pages open without a session, ProtectedRoute around none: signing in, the
 * about page, the token page a node being enrolled opens.
 */
const OPEN_PATHS = ['/auth-choice', '/auth/login', '/auth-callback', '/silent-renew', '/about', '/token'];
/** The pages asked once (ProtectedRoute once): a console session. */
const ONCE_PATH = '/session/';

// `once`: asked as the page opens alone. What runs in it lasts past the token it opened with.
const ProtectedRoute = ({once = false, children}) => {
    const location = useLocation();
    const {t} = useTranslation();
    const passed = useRef(false);
    // Read again as the session changes: a token renewed shows the page, one refused leaves it.
    useAuth();
    if (once && passed.current) {
        return children;
    }
    const token = localStorage.getItem("authToken");
    const authChoice = localStorage.getItem('authChoice');

    const authPaths = ['/auth-choice', '/auth/login', '/auth-callback', '/silent-renew'];
    if (authPaths.includes(location.pathname)) {
        return children;
    }

    if (authChoice === 'openid') {
        if (!token) {
            logger.warn("No OIDC token found, redirecting to /auth-choice");
            rememberReturn(location.pathname + location.search);
            return <Navigate to="/auth-choice" replace/>;
        }
        passed.current = true;
        return children;
    }

    // Expired, a tab reopened after a while: renewed with the refresh token (AuthProvider),
    // the page waiting for it rather than its requests refused.
    if (!isTokenValid(token) && hasRefreshToken()) {
        return (
            <div className="flex justify-center p-8">
                <Spinner label={t("auth.renewing")}/>
            </div>
        );
    }

    if (!isTokenValid(token)) {
        logger.warn("Invalid or expired token, redirecting to /auth-choice");
        localStorage.removeItem("authToken");
        localStorage.removeItem("tokenExpiration");
        localStorage.removeItem("authChoice");
        rememberReturn(location.pathname + location.search);
        return <Navigate to="/auth-choice" replace/>;
    }

    passed.current = true;
    return children;
};

/** How long the page waits at most for an expired OpenID session to be renewed at startup. */
const OIDC_HOLD_MS = 15000;

// The token page stands alone too: it is opened on a node to enroll, maybe with no session.
const AUTH_PATHS = ['/auth', '/login', '/silent-renew', '/token'];
// A session in a tab of its own: nothing of the webapp around it.
const BARE_PATHS = ['/session/'];

const App = () => {
    const authInfo = useAuthInfo();
    return (
        <AuthProvider>
            <OidcProvider>
                <OidcInitializer authInfo={authInfo}>
                    <AppShell authInfo={authInfo}/>
                </OidcInitializer>
            </OidcProvider>
        </AuthProvider>
    );
};

const AppShell = ({authInfo, sessionReady}) => {
    logger.info("App init");
    const location = useLocation();
    const mainRef = useRef(null);
    const auth = useAuth();
    const [sidebarOpen, toggleSidebar, {compact: compactMenu, fold: foldSidebar}] = useSidebarOpen();
    const narrowWindow = useMediaQuery(NARROW_QUERY);
    // The sign-in screens have no view to navigate to: no menu there.
    const bare = BARE_PATHS.some((path) => location.pathname.startsWith(path));
    const showSidebar = !bare && !AUTH_PATHS.some((path) => location.pathname.startsWith(path));
    // The alerts of the menu, read once: on its entries, and on its button while folded.
    // The assistant asks its first questions from the same state.
    const token = auth.accessToken ?? localStorage.getItem('authToken');
    // The menu state fed by a component of its own (MenuStateFeed): its events render
    // it alone, the shell only as the alerts change.
    const feedEnabled = showSidebar && sessionReady && isTokenValid(token);
    const sidebarAlerts = useMenuAlerts();

    // "n", for navigation, moves the focus to the menu, on the entry of the view on
    // display, unfolding the menu first when it is folded: the focus waits for it to
    // leave `inert`.
    useShortcut("n", () => {
        if (!showSidebar) return false;
        if (!sidebarOpen) toggleSidebar();
        window.requestAnimationFrame(() => {
            const menu = document.getElementById("app-sidebar");
            const entry = menu?.querySelector('a[aria-current="page"]') ?? menu?.querySelector("a, button");
            entry?.focus();
        });
        return true;
    });

    // Another view starts at its top. Not a panel opening over the view, nor its
    // filters changing: those keep the place in the list.
    useEffect(() => {
        if (mainRef.current) {
            mainRef.current.scrollTop = 0;
        }
        prepareForNavigation();
    }, [location.pathname]);

    const appContainerStyle = {
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: 'var(--surface)',
        color: 'var(--ink)',
    };

    const mainStyle = {
        flex: 1,
        minWidth: 0,
        // No -webkit-overflow-scrolling: touch, the default since iOS 13: Safari clips
        // the fixed panels opened in the page to the scroller, under the top bar.
        overflowY: 'auto',
        width: '100%',
    };

    return (
        <AiChatProvider>
                        <MenuStateFeed enabled={feedEnabled}/>
                        <div id="app-root-container" style={appContainerStyle}>
                            {!bare && (
                                <NavBar
                                    sidebarOpen={sidebarOpen}
                                    onToggleSidebar={toggleSidebar}
                                    menuAlert={sidebarOpen ? null : menuAlert(sidebarAlerts)}
                                    showSidebarToggle={showSidebar}
                                />
                            )}
                            <div style={{display: 'flex', flex: 1, minHeight: 0, position: 'relative'}}>
                                {/* Short of room, the menu folds once an entry is chosen; on a phone,
                                    it lies over the page rather than squeezing it. */}
                                {showSidebar && <Sidebar open={sidebarOpen} alerts={sidebarAlerts} onNavigate={compactMenu ? foldSidebar : undefined}
                                                         overlay={narrowWindow} onClose={foldSidebar}/>}
                                <main id="app-scroll-container" ref={mainRef} style={mainStyle}>
                                    {/* What the page is about, for someone new to OpenSVC. */}
                                    {!bare && <PageIntro/>}
                                    <Suspense fallback={<Loading/>}>
                                        {/* Which record each entry of the history showed: the Back and Forward of the panels. */}
                                        <PanelNavTracker/>
                                        {/* A view failing to display, the menu still leads to the others. */}
                                        <ErrorBoundary resetKey={location.pathname + location.search}>
                                        {sessionReady ? <Routes>
                                            <Route path="/" element={<Navigate to="/cluster" replace/>}/>
                                            <Route path="/cluster" element={<ProtectedRoute><ClusterView/></ProtectedRoute>}/>
                                            {/* Tabs of the Objects page now: an old link lands there. */}
                                            <Route path="/namespaces" element={<ProtectedRoute><Namespaces/></ProtectedRoute>}/>
                                            <Route path="/kinds" element={<ObjectsTab list="any"/>}/>
                                            <Route path="/heartbeats" element={<ProtectedRoute><Heartbeats/></ProtectedRoute>}/>
                                            <Route path="/nodes" element={<ProtectedRoute><NodesTable/></ProtectedRoute>}/>
                                            <Route path="/pools" element={<ProtectedRoute><Pools/></ProtectedRoute>}/>
                                            <Route path="/stores" element={<ProtectedRoute><Stores/></ProtectedRoute>}/>
                                            <Route path="/arrays" element={<ProtectedRoute><Arrays/></ProtectedRoute>}/>
                                            <Route path="/instances" element={<ProtectedRoute><Instances/></ProtectedRoute>}/>
                                            <Route path="/resources" element={<ProtectedRoute><Resources/></ProtectedRoute>}/>
                                            <Route path="/network" element={<ProtectedRoute><Network/></ProtectedRoute>}/>
                                            <Route path="/network/:networkName" element={<NetworkRedirect/>}/>
                                            <Route path="/objects" element={<ProtectedRoute><ObjectsRoute/></ProtectedRoute>}/>
                                            <Route path="/create" element={<ProtectedRoute><CreateObjectPage/></ProtectedRoute>}/>
                                            <Route path="/objects/:objectName" element={<ObjectRedirect/>}/>
                                            <Route path="/nodes/:node/objects/:objectName" element={<InstanceRedirect/>}/>
                                            <Route path="/whoami" element={<ProtectedRoute><WhoAmI/></ProtectedRoute>}/>
                                            <Route path="/glossary" element={<ProtectedRoute><Glossary/></ProtectedRoute>}/>
                                            <Route path="/relay" element={<ProtectedRoute><Relay/></ProtectedRoute>}/>
                                            {/* The legal information read by all, signed in or not. */}
                                            <Route path="/about" element={<About/>}/>
                                            <Route path="/token" element={<TokenPage/>}/>
                                            <Route path="/ai" element={<ProtectedRoute><AiRoute/></ProtectedRoute>}/>
                                            <Route path="/session/:kind" element={<ProtectedRoute once><SessionPage/></ProtectedRoute>}/>
                                            <Route path="/silent-renew" element={<SilentRenew/>}/>
                                            <Route path="/auth-callback" element={<OidcCallback/>}/>
                                            <Route path="/auth-choice" element={<AuthChoice authInfo={authInfo}/>}/>
                                            <Route path="/auth/login" element={<Login/>}/>
                                            <Route path="*" element={<Navigate to="/"/>}/>
                                        </Routes> : <Loading/>}
                                        </ErrorBoundary>
                                        {/* The record opened from a badge or the search palette, whatever
                                            the view, and the key that brings it back once closed. */}
                                        {sessionReady && showSidebar && localStorage.getItem("authToken") && (
                                            <ErrorBoundary resetKey={location.pathname + location.search}>
                                                <PeekPanel/>
                                                <PanelReopenKey/>
                                                <ShortcutsHelp/>
                                            </ErrorBoundary>
                                        )}
                                    </Suspense>
                                </main>
                            </div>
                            {/* The assistant over the page on display, folded to its button at first. */}
                            {!bare && <ErrorBoundary resetKey={location.pathname} fallback={null}><LiveAiDock/></ErrorBoundary>}
                        </div>
        </AiChatProvider>
    );
};

export default App;

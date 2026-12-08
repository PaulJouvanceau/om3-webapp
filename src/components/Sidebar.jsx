import {useState, useCallback, useEffect} from "react";
import {Link, NavLink, useLocation} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {cn} from "../ui/cn";
import {useMediaQuery} from "../ui/lib/media";
import {AlertMark} from "../ui/components/AlertMark";
import {CaretRightIcon, ExternalLinkIcon, SparklesIcon} from "../ui/icons";
import {ALL_LIST, OBJECT_LISTS, listUrl} from "../utils/objectLists";
import {useAiOffered} from "../hooks/useAiAvailable.js";
import AiActivityBadge from "./AiActivityBadge.jsx";

/**
 * The menu. The cluster: its title opens its overview, then what is looked at
 * daily, its links (the heartbeats), nodes and services, then four groups: the
 * data (volumes, configs, secrets), the infrastructure the objects run on
 * (networks, arrays, pools, stores, registries, the layers of the storage in
 * their order), the access (namespaces and users), and the inventory, every
 * object, instance and resource, listed flat across the kinds and the nodes.
 * The relay, when the cluster is one. The help: the assistant, the glossary,
 * the book, the about. Names alone, no icon, but the assistant's, as oc3 shows
 * it. The cluster overview and the user page are also reached from the top
 * bar: the logo and the user button.
 *
 * `id` keys the alert of an entry; `labelKey` is the catalog key of its name;
 * `list`, the list of the Objects page it opens; `assistant`, the entry of the
 * assistant, shown to whom can use it; `href`, a page out of the webapp. A
 * `group` holds entries of its own, under a title that folds them. A section
 * with `to` is an entry itself, its title the link.
 */
/** The documentation of OpenSVC, its book: a site of its own, opened in a new tab. */
export const BOOK_URL = "https://book.opensvc.com";

/** The entry of a list of the Objects page, named as its tab unless `labelKey` says otherwise. */
const listEntry = (list, labelKey = `objects.lists.${list}`) => ({id: `objects-${list}`, to: listUrl(list), labelKey, list});

export const NAV_SECTIONS = [
    {
        key: "cluster",
        labelKey: "nav.sections.cluster",
        // Its title, the overview of the cluster: the default view.
        id: "cluster",
        to: "/cluster",
        entries: [
            {id: "links", to: "/heartbeats", labelKey: "nav.routes.heartbeats"},
            {id: "nodes", to: "/nodes", labelKey: "nav.routes.nodes"},
            listEntry("services"),
            {
                group: "data",
                labelKey: "nav.groups.data",
                entries: [listEntry("volumes"), listEntry("configs"), listEntry("secrets")],
            },
            {
                group: "infrastructure",
                labelKey: "nav.groups.infrastructure",
                entries: [
                    {id: "networks", to: "/network", labelKey: "nav.routes.networks"},
                    {id: "arrays", to: "/arrays", labelKey: "nav.routes.arrays"},
                    {id: "pools", to: "/pools", labelKey: "nav.routes.pools"},
                    {id: "stores", to: "/stores", labelKey: "nav.routes.stores"},
                    listEntry("registries"),
                ],
            },
            {
                group: "access",
                labelKey: "nav.groups.access",
                entries: [
                    {id: "namespaces", to: "/namespaces", labelKey: "nav.routes.namespaces"},
                    listEntry("users"),
                ],
            },
            {
                // The objects broken down: all of them, an instance each on its node, a resource each.
                group: "inventory",
                labelKey: "nav.groups.inventory",
                entries: [
                    listEntry(ALL_LIST, "nav.routes.objects"),
                    {id: "instances", to: "/instances", labelKey: "nav.routes.instances"},
                    {id: "resources", to: "/resources", labelKey: "nav.routes.resources"},
                ],
            },
        ],
    },
    {
        // The relay this cluster is, when it is one: a site has one relay cluster, usually.
        key: "relay",
        labelKey: "nav.sections.relay",
        id: "relay",
        to: "/relay",
        entries: [],
    },
    {
        // The assistant, then the words of OpenSVC, said plainly, then its book.
        key: "help",
        labelKey: "nav.sections.help",
        entries: [
            {id: "ai", to: "/ai", labelKey: "nav.routes.ai", assistant: true},
            {id: "glossary", to: "/glossary", labelKey: "nav.routes.glossary"},
            {id: "book", href: BOOK_URL, labelKey: "nav.routes.book"},
            {id: "about", to: "/about", labelKey: "nav.routes.about"},
        ],
    },
];

/** The entries of a list of them, those of its groups in their place, the groups out. */
export const leafEntries = (entries) => entries.flatMap((entry) => (entry.group === undefined ? [entry] : leafEntries(entry.entries)));

/**
 * The alert of an entry, when something calls for attention: a round badge over
 * the right end of its link, orange or red, what it is about for screen
 * readers. None while all is well: the menu counts nothing.
 */
function AlertBadge({id, alert}) {
    return (
        <AlertMark
            level={alert.level}
            text={alert.text}
            testId={`alert-${id}`}
            className="pointer-events-auto absolute top-1/2 right-2 -translate-y-1/2"
        />
    );
}

const SIDEBAR_KEY = "om3.sidebar";

/** Folding the menu is a display comfort, specific to the browser: it does not go in the URL. */
function readSidebarOpen() {
    try {
        return localStorage.getItem(SIDEBAR_KEY) !== "closed";
    } catch {
        // Private browsing or storage refused: the menu opens, as by default.
        return true;
    }
}

/** Open state of the sidebar, remembered in local storage. */
/** A window short of room, below lg (1200px): the menu takes too much of it to stay open. */
export const COMPACT_QUERY = "(max-width:1199.95px)";

/**
 * Open state of the sidebar, and what toggles it. A wide window remembers it in
 * local storage. A window short of room (`compact`) has it folded: by default, on
 * becoming so, and once an entry is chosen (`fold`), unfolded the time to choose,
 * a choice not remembered.
 */
export function useSidebarOpen() {
    const compact = useMediaQuery(COMPACT_QUERY);
    const [open, setOpen] = useState(readSidebarOpen);
    const [compactOpen, setCompactOpen] = useState(false);
    useEffect(() => {
        if (compact) setCompactOpen(false);
    }, [compact]);
    const toggle = useCallback(() => {
        if (compact) {
            setCompactOpen((previous) => !previous);
            return;
        }
        setOpen((previous) => {
            const next = !previous;
            try {
                localStorage.setItem(SIDEBAR_KEY, next ? "open" : "closed");
            } catch {
                // Preference not remembered: without consequence for the current session.
            }
            return next;
        });
    }, [compact]);
    const fold = useCallback(() => setCompactOpen(false), []);
    return [compact ? compactOpen : open, toggle, {compact, fold}];
}

const LEVELS = ["warn", "down"];

/**
 * The alert of the folded menu, on its button: the worst of the alerts of its
 * entries, all of them said for screen readers. None while all is well.
 */
export function menuAlert(alerts) {
    const raised = Object.values(alerts ?? {}).map((entry) => entry?.alert).filter(Boolean);
    if (raised.length === 0) return null;
    const level = raised.reduce((worst, a) => (LEVELS.indexOf(a.level) > LEVELS.indexOf(worst) ? a.level : worst), "warn");
    return {level, text: raised.map((a) => a.text).join("\n")};
}

const LINK = "flex items-center gap-2 rounded-(--radius-control) px-2 py-1 text-ink-muted hover:text-ink";
const CURRENT = "bg-accent-soft text-ink";
const TITLE = "px-2 pt-1 pb-1 text-[0.6875rem] font-semibold tracking-wider text-ink-muted uppercase";

/** The list of the Objects page shown, the services one when the URL names none it knows. */
function shownList(location) {
    if (location.pathname !== "/objects") return null;
    const list = new URLSearchParams(location.search).get("list");
    return [ALL_LIST, ...OBJECT_LISTS].includes(list) ? list : OBJECT_LISTS[0];
}

const GROUPS_KEY = "om3.sidebar.groups";

/** The groups the user folded, remembered in local storage as the menu is. */
function readFoldedGroups() {
    try {
        const folded = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]");
        return Array.isArray(folded) ? folded : [];
    } catch {
        // Private browsing, storage refused or a value not ours: every group open, as by default.
        return [];
    }
}

/** The groups folded, and what folds or unfolds one, remembered when it can be. */
function useFoldedGroups() {
    const [folded, setFolded] = useState(readFoldedGroups);
    const setGroupOpen = useCallback((group, open) => {
        setFolded((previous) => {
            if (open !== previous.includes(group)) return previous;
            const next = open ? previous.filter((g) => g !== group) : [...previous, group];
            try {
                localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
            } catch {
                // Not remembered: without consequence for the current session.
            }
            return next;
        });
    }, []);
    return [folded, setGroupOpen];
}

/** Whether `entry` leads to the page shown: its list, or its page or a page under it. */
function isCurrent(entry, location, shown) {
    if (entry.list !== undefined) return shown === entry.list;
    if (entry.to === undefined) return false;
    return location.pathname === entry.to || location.pathname.startsWith(`${entry.to}/`);
}

/**
 * A group of entries: a title that folds and unfolds them, open unless the user
 * folded it, and opened again when the page shown is one of its entries, so that
 * the current entry is always in sight. Folded, it raises the worst alert of its
 * entries, which are out of sight.
 */
function NavGroup({group, alerts, onNavigate, assistant, folded, setGroupOpen}) {
    const {t} = useTranslation();
    const location = useLocation();
    const shown = shownList(location);
    const leaves = leafEntries(group.entries);
    const holdsCurrent = leaves.some((entry) => isCurrent(entry, location, shown));
    const open = !folded.includes(group.group);
    useEffect(() => {
        if (holdsCurrent) setGroupOpen(group.group, true);
    }, [holdsCurrent, group.group, setGroupOpen]);
    const listId = `nav-group-${group.group}`;
    const alert = open ? null : menuAlert(Object.fromEntries(leaves.map(({id}) => [id, alerts[id]])));
    return (
        <li>
            <div className="relative">
                <button
                    type="button"
                    data-nav-group={group.group}
                    aria-expanded={open}
                    aria-controls={open ? listId : undefined}
                    onClick={() => setGroupOpen(group.group, !open)}
                    className={cn(LINK, "group w-full cursor-pointer gap-1 text-left")}
                >
                    {t(group.labelKey)}
                    {/* A caret after its name, pointing down when it is open. */}
                    <CaretRightIcon
                        aria-hidden="true"
                        className={cn("h-3 w-3 shrink-0 opacity-70 transition-transform group-hover:opacity-100", open && "rotate-90")}
                    />
                </button>
                {alert && <AlertBadge id={`group-${group.group}`} alert={alert}/>}
            </div>
            {open && (
                <EntryList
                    id={listId}
                    entries={group.entries}
                    alerts={alerts}
                    onNavigate={onNavigate}
                    assistant={assistant}
                    folded={folded}
                    setGroupOpen={setGroupOpen}
                />
            )}
        </li>
    );
}

/**
 * Entries, indented under their title along a line that ties them to it. An entry
 * of the objects is current when its list is the one shown, the page being the
 * same for all of them.
 */
function EntryList({id, entries, alerts, onNavigate, assistant, folded, setGroupOpen}) {
    const {t} = useTranslation();
    const location = useLocation();
    const shown = shownList(location);
    return (
        <ul id={id} className="ml-2 border-l border-line pl-1">
            {entries.filter((entry) => assistant || !entry.assistant).map((entry) => {
                if (entry.group !== undefined) {
                    return (
                        <NavGroup
                            key={`group-${entry.group}`}
                            group={entry}
                            alerts={alerts}
                            onNavigate={onNavigate}
                            assistant={assistant}
                            folded={folded}
                            setGroupOpen={setGroupOpen}
                        />
                    );
                }
                const {id: entryId, to, href, labelKey, list, assistant: isAssistant} = entry;
                const link = href !== undefined ? (
                    // Out of the webapp: a new tab, the page and its state kept; said so, an arrow
                    // leaving a box after its name, and in words to a screen reader.
                    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onNavigate} className={cn(LINK, "group")}>
                        {t(labelKey)}
                        <ExternalLinkIcon aria-hidden="true" width={12} height={12} className="shrink-0 opacity-70 group-hover:opacity-100"/>
                        <span className="sr-only">{t("nav.opensInNewTab")}</span>
                    </a>
                ) : list === undefined ? (
                    <NavLink
                        to={to}
                        onClick={onNavigate}
                        className={({isActive}) => cn(LINK, isAssistant && "flex items-center gap-1.5", isActive && CURRENT)}
                    >
                        {/* Its logo keeps its tint: it names the assistant, as in oc3. */}
                        {isAssistant && <SparklesIcon width={14} height={14} className="shrink-0 text-accent"/>}
                        {t(labelKey)}
                        {/* A turn of the assistant goes on while the user is on another page. */}
                        {isAssistant && <AiActivityBadge/>}
                    </NavLink>
                ) : (
                    <Link to={to} onClick={onNavigate} aria-current={shown === list ? "page" : undefined} className={cn(LINK, shown === list && CURRENT)}>
                        {t(labelKey)}
                    </Link>
                );
                return (
                    <li key={entryId}>
                        <div className="relative">
                            {link}
                            {alerts[entryId]?.alert && <AlertBadge id={entryId} alert={alerts[entryId].alert}/>}
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}

/** A section of the menu: its title, then its entries, and the groups of them. */
function NavSection({section, alerts, onNavigate, assistant, folded, setGroupOpen}) {
    const {t} = useTranslation();
    const location = useLocation();
    const titleId = `nav-section-${section.key}`;
    const current = location.pathname === section.to;
    return (
        <section aria-labelledby={titleId} className="mb-3">
            {section.to === undefined ? (
                <h2 id={titleId} className={TITLE}>{t(section.labelKey)}</h2>
            ) : (
                // The title opens the page of the section, as an entry does its own.
                <h2 id={titleId} className="relative">
                    <Link
                        to={section.to}
                        onClick={onNavigate}
                        aria-current={current ? "page" : undefined}
                        className={cn(TITLE, "group flex items-center gap-0.5 rounded-(--radius-control) hover:text-ink pointer-coarse:min-h-6", current && CURRENT)}
                    >
                        {t(section.labelKey)}
                        {/* A caret after its name: a page it opens, not a heading alone (the help's), even
                            with no entry under it (the relay's). */}
                        <CaretRightIcon aria-hidden="true" data-title-caret="" className="h-3 w-3 shrink-0 opacity-70 group-hover:opacity-100"/>
                    </Link>
                    {alerts[section.id]?.alert && <AlertBadge id={section.id} alert={alerts[section.id].alert}/>}
                </h2>
            )}
            {/* None, no line. */}
            {section.entries.length > 0 && (
                <EntryList
                    entries={section.entries}
                    alerts={alerts}
                    onNavigate={onNavigate}
                    assistant={assistant}
                    folded={folded}
                    setGroupOpen={setGroupOpen}
                />
            )}
        </section>
    );
}

/**
 * From the keyboard, as in oc3: "n" brings the focus to the menu (App), the arrows
 * move from one entry to the next, Home and End go to the ends, and Escape gives
 * the focus back to the page.
 */
function onMenuKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        return;
    }
    // The links and the titles of the groups, which fold them.
    const stops = [...event.currentTarget.querySelectorAll("a, button[data-nav-group]")];
    const at = stops.findIndex((element) => element === document.activeElement);
    const next =
        event.key === "ArrowDown" ? stops[Math.min(at + 1, stops.length - 1)]
            : event.key === "ArrowUp" ? stops[Math.max(at - 1, 0)]
                : event.key === "Home" ? stops[0]
                    : event.key === "End" ? stops[stops.length - 1]
                        : undefined;
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
}

/**
 * Side menu, after the oc3 one. Foldable from the button at the top left of the
 * header: folded, it keeps its place in the layout but not its width, and `inert`
 * takes it out of the keyboard path. `overlay`, on a phone, it lies over the page
 * rather than pushing it aside, a veil over the rest: a tap on the veil or Escape
 * folds it (`onClose`).
 */
export function Sidebar({open, alerts = {}, onNavigate, overlay = false, onClose}) {
    const {t} = useTranslation();
    // The assistant, for a cluster whose configuration names an agent, to an
    // OpenID session: the agent takes no other.
    const assistant = useAiOffered();
    const shown = overlay && open;
    const [folded, setGroupOpen] = useFoldedGroups();
    useEffect(() => {
        if (!shown || !onClose) return undefined;
        const onKeyDown = (event) => {
            if (event.key === "Escape") onClose();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [shown, onClose]);
    return (
        <>
            {shown && (
                <div
                    data-testid="sidebar-veil"
                    aria-hidden="true"
                    className="absolute inset-0 z-20 bg-ink/20"
                    onClick={onClose}
                />
            )}
            <aside
                id="app-sidebar"
                inert={!open}
                className={cn(
                    "shrink-0 overflow-x-hidden overflow-y-auto border-r border-line bg-surface-raised transition-[width] duration-200 ease-out",
                    overlay && "absolute inset-y-0 left-0 z-30 shadow-lg",
                    open ? "w-60" : "w-0 border-r-0"
                )}
            >
                <nav aria-label={t("nav.main")} aria-keyshortcuts="n" onKeyDown={onMenuKeyDown} className="w-60 p-2">
                    {NAV_SECTIONS.map((section) => (
                        <NavSection
                            key={section.key}
                            section={section}
                            alerts={alerts}
                            onNavigate={onNavigate}
                            assistant={assistant}
                            folded={folded}
                            setGroupOpen={setGroupOpen}
                        />
                    ))}
                </nav>
            </aside>
        </>
    );
}

/*
 * The tabs of the Objects page, an entry each in the menu too. The first one, All,
 * lists them all; then the objects split by what they are: the services running on
 * the nodes, the volumes, the configurations (with the cluster object), the
 * secrets, the users, the image registries. No tab of the backup stores: the
 * stores of the cluster, its store objects with them, are a view of their own
 * (/stores); a store object is listed in All, and in the panel of its namespace. The tab is in the URL, `list=…` ("any" for All); the
 * services tab, the one shown by default, without it. The namespaces are a view
 * of the cluster of their own (/namespaces), no longer a tab.
 */

export const OBJECT_LISTS = ["services", "volumes", "configs", "secrets", "users", "registries"];

/** The tab listing the objects of all the others. */
export const ALL_LIST = "any";

export const OBJECTS_TABS = [ALL_LIST, ...OBJECT_LISTS];

/** The address of the Objects page on a list: the services one without `list`. */
export const listUrl = (list) => (list === OBJECT_LISTS[0] ? "/objects" : `/objects?list=${list}`);

const LIST_OF_KIND = {vol: "volumes", cfg: "configs", ccfg: "configs", sec: "secrets", usr: "users", registry: "registries", store: "stores"};

/** The tab an object of `kind` is listed in, besides All: a store, in a namespace panel only. */
export const listOfKind = (kind) => LIST_OF_KIND[kind] ?? "services";

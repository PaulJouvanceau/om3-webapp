/*
 * The tabs of the Objects page, an entry each in the menu too. The first one, All,
 * lists them all; then the objects split by what they are: the services running on
 * the nodes, the volumes, the configurations, the
 * secrets, the users, the image registries, the backup stores; then what the
 * cluster offers that an object defines (system/pool/<name>, system/network/<name>,
 * system/array/<name>), a tab each. The stores, pools, networks and arrays of a
 * section of the cluster configuration, no object, on their pages only (/stores,
 * /pools, /network, /arrays), with those of objects. A switch object, in All; the
 * cluster object too, no configuration of keys as a cfg is, its page the Cluster one. The
 * tab is in the URL, `list=…` ("any" for All); the
 * services tab, the one shown by default, without it. The namespaces are a view
 * of the cluster of their own (/namespaces), no longer a tab.
 */

export const OBJECT_LISTS = ["services", "volumes", "configs", "secrets", "users", "registries", "stores", "pools", "networks", "arrays"];

/** The tab listing the objects of all the others. */
export const ALL_LIST = "any";

export const OBJECTS_TABS = [ALL_LIST, ...OBJECT_LISTS];

/** The address of the Objects page on a list: the services one without `list`. */
export const listUrl = (list) => (list === OBJECT_LISTS[0] ? "/objects" : `/objects?list=${list}`);

const LIST_OF_KIND = {
    vol: "volumes", cfg: "configs", sec: "secrets", usr: "users", registry: "registries", store: "stores",
    pool: "pools", network: "networks", array: "arrays", switch: ALL_LIST, ccfg: ALL_LIST,
};

/** The tab an object of `kind` is listed in, besides All: a switch and the cluster object, in All only. */
export const listOfKind = (kind) => LIST_OF_KIND[kind] ?? "services";

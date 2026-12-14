/**
 * A resource of an instance by its rid, wherever the instance reports it: among its
 * own (status.resource), then among those its containers run, as their encapsulated
 * agents report them (status.encap[container].resource), one per container running it,
 * by container. The status board lists those under their container: a panel reading
 * the instance's own alone found nothing of them, no type, no node, no action.
 */
export function instanceResources(status, rid) {
    const own = status?.resource?.[rid];
    const inContainers = Object.entries(status?.encap ?? {})
        .filter(([, encap]) => encap?.resource?.[rid] !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([container, encap]) => ({container, r: encap.resource[rid]}));
    return [...(own === undefined ? [] : [{container: undefined, r: own}]), ...inContainers];
}

/** The resource `rid` of an instance: its own, else the first a container of it runs. */
export const instanceResource = (status, rid) => instanceResources(status, rid)[0]?.r;

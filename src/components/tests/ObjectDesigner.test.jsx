import {useState} from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeAll, beforeEach, describe, expect, test, vi} from 'vitest';
import {ObjectDesigner, clearDesignerCache} from '../ObjectDesigner';

const URL = '/api/object/path/ns1/svc/db/config/keywords';
const CLUSTER_URL = '/api/cluster/config/keywords';

/** The designer as its caller holds it: the sections kept, shown as written. */
function Designer({initial, ...props}) {
    const [sections, setSections] = useState(initial);
    return (
        <>
            <ObjectDesigner kind="svc" namespace="ns1" keywordsUrl={URL} sections={sections} onChange={setSections} {...props}/>
            <output data-testid="design">{JSON.stringify(sections)}</output>
        </>
    );
}

const design = () => JSON.parse(screen.getByTestId('design').textContent);
const sectionOf = (name) => design().find((s) => s.name === name);
const json = (body) => new Response(JSON.stringify(body), {status: 200, headers: {'Content-Type': 'application/json'}});

describe('ObjectDesigner', () => {
    // The answers by address; a function, called with the request; none, a 404.
    let answers;

    beforeAll(() => {
        Element.prototype.scrollIntoView ??= vi.fn();
    });

    beforeEach(() => {
        clearDesignerCache();
        localStorage.setItem('authToken', 'tok');
        answers = {[`${URL}?driver=DEFAULT`]: json({items: [{section: 'DEFAULT', option: 'nodes'}]})};
        global.fetch = vi.fn(async (url) => {
            const answer = answers[String(url)];
            if (typeof answer === 'function') return answer();
            return answer ? answer.clone() : new Response('{"detail": "not found"}', {status: 404});
        });
    });

    afterEach(() => {
        localStorage.clear();
    });

    const keywords = (driver, body, url = URL) => {
        answers[`${url}?driver=${encodeURIComponent(driver)}`] = json(body);
    };
    const pick = (name) => fireEvent.click(within(screen.getByRole('navigation', {name: 'Sections'})).getByRole('button', {name: new RegExp(`^${name.replace(/[#.]/g, '\\$&')}`)}));

    describe('the env section, free variables', () => {
        test('a variable added: its name and its value typed, written in env', async () => {
            render(<Designer initial={[{name: 'DEFAULT', entries: []}, {name: 'env', entries: []}]}/>);
            pick('env');
            expect(screen.getByText(/Free variables of the object/)).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', {name: 'Add a variable'}));
            fireEvent.change(screen.getByRole('textbox', {name: 'Variable'}), {target: {value: 'PORT'}});
            fireEvent.change(screen.getByRole('textbox', {name: 'Value of PORT'}), {target: {value: '8080'}});
            expect(sectionOf('env').entries).toEqual([{key: 'PORT', value: '8080'}]);
            await act(async () => {});
        });

        test('a value on several lines: edited in a text area, its line breaks kept', async () => {
            render(<Designer initial={[{name: 'DEFAULT', entries: []}, {name: 'env', entries: [{key: 'SCRIPT', value: 'echo a\necho b'}]}]}/>);
            pick('env');
            const value = screen.getByRole('textbox', {name: 'Value of SCRIPT'});
            expect(value.tagName).toBe('TEXTAREA');
            expect(value).toHaveValue('echo a\necho b');
            fireEvent.change(value, {target: {value: 'echo a\necho b\necho c'}});
            expect(sectionOf('env').entries).toEqual([{key: 'SCRIPT', value: 'echo a\necho b\necho c'}]);
            await act(async () => {});
        });
    });

    test('a resource removed: gone from the design, DEFAULT shown in its place', async () => {
        keywords('fs.flag', {items: [{section: 'fs', option: 'mnt', text: 'The mount point.'}]});
        render(<Designer initial={[{name: 'DEFAULT', entries: []}, {name: 'fs#1', group: 'fs', type: 'flag', entries: [{key: 'mnt', value: '/srv'}]}]}/>);
        pick('fs#1');
        expect(screen.getByRole('list', {name: 'The keywords of fs#1'})).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Remove fs#1'}));
        expect(design().map((s) => s.name)).toEqual(['DEFAULT']);
        expect(screen.getByRole('list', {name: 'The keywords of DEFAULT'})).toBeInTheDocument();
        await act(async () => {});
    });

    test('root, its choice not held by the caller: the keywords only root may set shown on demand', async () => {
        keywords('DEFAULT', {items: [
            {section: 'DEFAULT', option: 'nodes', grant: ''},
            {section: 'DEFAULT', option: 'priority', grant: 'root'},
        ]});
        render(<Designer initial={[{name: 'DEFAULT', entries: []}]} isRoot/>);
        const show = await screen.findByRole('checkbox', {name: 'Show the keywords only root may set'});
        fireEvent.click(screen.getByRole('button', {name: 'More'}));
        const offered = () => [...document.querySelectorAll('[data-keyword]')].map((e) => e.dataset.keyword);
        expect(offered()).toEqual(['nodes']);
        fireEvent.click(show);
        expect(offered()).toEqual(['nodes', 'priority']);
    });

    test('a keyword applying on a condition of the section itself: said ignored while it fails', async () => {
        keywords('ip.netns', {items: [
            {section: 'ip', option: 'mode', candidates: ['bridge', 'ovs']},
            {section: 'ip', option: 'vlan_tag', depends: ['.mode=ovs']},
        ]});
        render(<Designer initial={[{name: 'DEFAULT', entries: []}, {name: 'ip#1', group: 'ip', type: 'netns', entries: [{key: 'mode', value: 'bridge'}, {key: 'vlan_tag', value: '10'}]}]} isRoot/>);
        pick('ip#1');
        expect(await screen.findByText('Ignored: it applies only where mode=ovs.')).toBeInTheDocument();
        fireEvent.change(screen.getByRole('combobox', {name: 'Value of mode'}), {target: {value: 'ovs'}});
        expect(screen.queryByText(/Ignored: it applies only where/)).toBeNull();
    });

    describe('the strategies a selector keyword chooses', () => {
        const QUIESCE = (keyword) => ({
            items: [{section: 'DEFAULT', option: 'quiesce', group: 'quiesce', ...keyword}, {section: 'DEFAULT', option: 'quiesce_input', group: 'quiesce'}],
            groups: [{id: 'quiesce', name: 'Quiesce', order: 50, strategies: [
                {id: 'pause', name: 'Pause the processes', uses: [], excludes: ['quiesce_input'], requires: [], when: ['quiesce=pause']},
                {id: 'command', name: 'Run a command', uses: ['quiesce_input'], excludes: [], requires: [], when: ['quiesce!=pause']},
            ]}],
        });
        const bar = async () => {
            if (!screen.queryByRole('group', {name: 'How to set Quiesce'})) fireEvent.click(await screen.findByRole('button', {name: 'More'}));
            return screen.getByRole('group', {name: 'How to set Quiesce'});
        };

        test('another picked: its selector rewritten in place, the keywords after it kept in order', async () => {
            keywords('DEFAULT', QUIESCE({candidates: ['pause', 'command']}));
            render(<Designer initial={[{name: 'DEFAULT', entries: [{key: 'quiesce', value: 'command'}, {key: 'nodes', value: '*'}]}]}/>);
            await waitFor(() => expect(screen.getByRole('button', {name: 'More'})).toBeEnabled());
            const group = await bar();
            expect(within(group).getByRole('button', {name: 'Run a command'})).toHaveAttribute('aria-pressed', 'true');
            fireEvent.click(within(group).getByRole('button', {name: 'Pause the processes'}));
            expect(sectionOf('DEFAULT').entries).toEqual([{key: 'quiesce', value: 'pause'}, {key: 'nodes', value: '*'}]);
        });

        test('one its selector cannot be written to choose: not offered, said chosen by the configuration', async () => {
            // Set to its default, no other value told: removing it or writing another chooses nothing else.
            keywords('DEFAULT', QUIESCE({default: 'pause'}));
            render(<Designer initial={[{name: 'DEFAULT', entries: [{key: 'quiesce', value: 'pause'}]}]}/>);
            await waitFor(() => expect(screen.getByRole('button', {name: 'More'})).toBeEnabled());
            const command = within(await bar()).getByRole('button', {name: 'Run a command'});
            expect(command).toBeDisabled();
            expect(command).toHaveAttribute('title', 'Run a command is chosen by a keyword of the configuration.');
        });
    });

    describe('the values picked from a list', () => {
        const VOLUME = [{name: 'DEFAULT', entries: []}, {name: 'volume#1', group: 'volume', type: '', entries: [{key: 'pool', value: ''}]}];

        beforeEach(() => {
            answers[`${URL}?section=volume%231`] = json({items: [{section: 'volume', option: 'pool'}]});
            answers['/api/pool'] = json({items: [
                {name: 'p1', type: 'directory', size: 100, free: 50},
                {name: 'p2', type: 'zfs', size: 100, free: 10},
            ]});
        });

        test('the arrows move among the picks, round; Escape closes them, an arrow opens them again', async () => {
            render(<Designer initial={VOLUME} isRoot/>);
            pick('volume#1');
            const pool = await screen.findByRole('combobox', {name: 'Value of pool'});
            const list = () => screen.queryByRole('listbox', {name: 'The values of pool'});
            await waitFor(() => {
                fireEvent.click(pool);
                expect(list()).not.toBeNull();
            });
            const selected = () => within(list()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true').dataset.pick;
            expect(selected()).toBe('p1');
            fireEvent.keyDown(pool, {key: 'ArrowDown'});
            expect(selected()).toBe('p2');
            fireEvent.keyDown(pool, {key: 'ArrowDown'});
            expect(selected()).toBe('p1');
            fireEvent.keyDown(pool, {key: 'ArrowUp'});
            expect(selected()).toBe('p2');
            fireEvent.keyDown(pool, {key: 'Escape'});
            expect(list()).toBeNull();
            fireEvent.keyDown(pool, {key: 'ArrowDown'});
            expect(list()).not.toBeNull();
            // The one moved to kept.
            fireEvent.keyDown(pool, {key: 'Enter'});
            expect(pool).toHaveValue('p2');
        });

        test('the pointer over a pick makes it the active one; the field left, the picks closed', async () => {
            render(<Designer initial={VOLUME} isRoot/>);
            pick('volume#1');
            const pool = await screen.findByRole('combobox', {name: 'Value of pool'});
            const list = () => screen.queryByRole('listbox', {name: 'The values of pool'});
            await waitFor(() => {
                fireEvent.click(pool);
                expect(list()).not.toBeNull();
            });
            const second = within(list()).getAllByRole('option')[1];
            fireEvent.mouseEnter(second);
            expect(second).toHaveAttribute('aria-selected', 'true');
            fireEvent.blur(pool);
            expect(list()).toBeNull();
        });

        test('a pool of no free space said 0 B free; not root, a pool its namespace claims but cannot read, offered bare', async () => {
            answers['/api/pool'] = json({items: [{name: 'p1', type: 'directory', size: 100, free: 0}]});
            const {unmount} = render(<Designer initial={VOLUME} isRoot/>);
            pick('volume#1');
            const pool = await screen.findByRole('combobox', {name: 'Value of pool'});
            await waitFor(() => {
                fireEvent.click(pool);
                expect(screen.getByRole('option')).toHaveTextContent('p1directory0 B free');
            });
            unmount();
            clearDesignerCache();
            answers['/api/object/path/ns1/nscfg/namespace/config/file'] = new Response('[claim#1]\ntype = pool\nname = p9\n', {status: 200});
            render(<Designer initial={VOLUME}/>);
            pick('volume#1');
            const claimed = await screen.findByRole('combobox', {name: 'Value of pool'});
            await waitFor(() => {
                fireEvent.click(claimed);
                expect(screen.getByRole('option')).toHaveTextContent(/^p9$/);
            });
        });

        test('not root, its namespace of no configuration: no pool offered', async () => {
            render(<Designer initial={VOLUME}/>);
            await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/object/path/ns1/nscfg/namespace/config/file', expect.anything()));
            await act(async () => {});
            pick('volume#1');
            expect(screen.getByRole('textbox', {name: 'Value of pool'})).not.toHaveAttribute('aria-expanded');
        });

        test('not root, the claims of its namespace not read: no pool nor network offered, any typed', async () => {
            answers['/api/object/path/ns1/nscfg/namespace/config/file'] = () => Promise.reject(new Error('Failed to fetch'));
            answers['/api/network'] = json({items: [{name: 'default', type: 'bridge', network: '10.22.0.0/16'}]});
            keywords('ip.netns', {items: [{section: 'ip', option: 'network'}]});
            render(<Designer initial={[...VOLUME, {name: 'ip#1', group: 'ip', type: 'netns', entries: [{key: 'network', value: ''}]}]}/>);
            await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/object/path/ns1/nscfg/namespace/config/file', expect.anything()));
            await act(async () => {});
            pick('volume#1');
            expect(screen.getByRole('textbox', {name: 'Value of pool'})).not.toHaveAttribute('aria-expanded');
            pick('ip#1');
            const network = screen.getByRole('textbox', {name: 'Value of network'});
            fireEvent.click(network);
            expect(screen.queryByRole('listbox')).toBeNull();
            fireEvent.change(network, {target: {value: 'mine'}});
            expect(sectionOf('ip#1').entries).toEqual([{key: 'network', value: 'mine'}]);
        });
    });

    test('a keyword set clicked: what it does, the grant it needs, until clicked again; removed by its cross', async () => {
        keywords('DEFAULT', {items: [
            {section: 'DEFAULT', option: 'nodes'},
            {section: 'DEFAULT', option: 'priority', text: 'The priority.', grantDoc: 'Root alone sets it.'},
        ]});
        render(<Designer initial={[{name: 'DEFAULT', entries: [{key: 'priority', value: '10'}]}]}/>);
        const name = await screen.findByRole('button', {name: 'priority'});
        await waitFor(() => {
            fireEvent.click(name);
            expect(screen.getByText('Root alone sets it.')).toHaveClass('text-state-warn');
        });
        expect(screen.getByText('The priority.')).toBeInTheDocument();
        fireEvent.click(name);
        expect(screen.queryByText('The priority.')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Remove priority'}));
        expect(sectionOf('DEFAULT').entries).toEqual([]);
    });

    test('a keyword to add: what it does shown on demand, hidden again', async () => {
        keywords('DEFAULT', {items: [{section: 'DEFAULT', option: 'nodes', text: 'The nodes it runs on.'}]});
        render(<Designer initial={[{name: 'DEFAULT', entries: []}]}/>);
        const more = await screen.findByRole('button', {name: 'More'});
        await waitFor(() => expect(more).toBeEnabled());
        fireEvent.click(more);
        const doc = screen.getByRole('button', {name: 'What nodes does'});
        fireEvent.click(doc);
        expect(doc).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getAllByText('The nodes it runs on.').length).toBeGreaterThan(0);
        fireEvent.click(doc);
        expect(doc).toHaveAttribute('aria-expanded', 'false');
    });

    test('a resource to add cancelled: back to the section shown', async () => {
        render(<Designer initial={[{name: 'DEFAULT', entries: []}]}/>);
        fireEvent.click(screen.getByRole('button', {name: 'Add a resource'}));
        fireEvent.click(await screen.findByRole('button', {name: 'Cancel'}));
        expect(screen.getByRole('list', {name: 'The keywords of DEFAULT'})).toBeInTheDocument();
    });

    test('the section shown gone from the sections given: the first one shown', async () => {
        keywords('fs.flag', {items: [{section: 'fs', option: 'mnt'}]});
        const fs = {name: 'fs#1', group: 'fs', type: 'flag', entries: [{key: 'mnt', value: '/srv'}]};
        const onChange = vi.fn();
        const {rerender} = render(<ObjectDesigner kind="svc" namespace="ns1" keywordsUrl={URL} sections={[{name: 'DEFAULT', entries: []}, fs]} onChange={onChange}/>);
        pick('fs#1');
        expect(screen.getByRole('list', {name: 'The keywords of fs#1'})).toBeInTheDocument();
        rerender(<ObjectDesigner kind="svc" namespace="ns1" keywordsUrl={URL} sections={[{name: 'DEFAULT', entries: []}]} onChange={onChange}/>);
        expect(screen.getByRole('list', {name: 'The keywords of DEFAULT'})).toBeInTheDocument();
        await act(async () => {});
    });

    test('the disk of a kvm guest picked among the disks and volumes of the design', async () => {
        keywords('container.kvm', {items: [{section: 'container', option: 'disk'}]});
        render(<Designer initial={[
            {name: 'DEFAULT', entries: []},
            {name: 'container#1', group: 'container', type: 'kvm', entries: [{key: 'disk', value: ''}]},
            {name: 'disk#1', group: 'disk', type: 'lv', entries: []},
            {name: 'volume#1', group: 'volume', type: '', entries: []},
        ]}/>);
        pick('container#1');
        const disk = screen.getByRole('combobox', {name: 'Value of disk'});
        fireEvent.click(disk);
        expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['disk#1disk.lv', 'volume#1volume']);
        await act(async () => {});
    });

    test('a keyword applying on a condition of its section met by the default of the keyword tested: not said ignored', async () => {
        keywords('ip.netns', {items: [
            {section: 'ip', option: 'mode', candidates: ['bridge', 'ovs'], default: 'ovs'},
            {section: 'ip', option: 'vlan_tag', depends: ['.mode=ovs']},
        ]});
        render(<Designer initial={[{name: 'DEFAULT', entries: []}, {name: 'ip#1', group: 'ip', type: 'netns', entries: [{key: 'vlan_tag', value: '10'}]}]} isRoot/>);
        pick('ip#1');
        await screen.findByRole('textbox', {name: 'Value of vlan_tag'});
        await act(async () => {});
        expect(screen.queryByText(/Ignored: it applies only where/)).toBeNull();
    });

    test('strategies the daemon tells no keyword, selector nor requirement of (null lists): chosen by a click all the same', async () => {
        keywords('DEFAULT', {
            items: [
                {section: 'DEFAULT', option: 'nodes'},
                {section: 'DEFAULT', option: 'quiesce_input', group: 'quiesce'},
            ],
            groups: [
                {id: 'quiesce', name: 'Quiesce', order: 50, required: true, text: '', strategies: [
                    {id: 'none', name: 'Nothing', text: 'Nothing done.', uses: null, excludes: null, requires: null, when: null},
                    {id: 'command', name: 'Run a command', text: '', uses: ['quiesce_input'], excludes: [], requires: null, when: null},
                ]},
                {id: 'other', name: 'Other', order: 60, text: '', strategies: null},
            ],
        });
        render(<Designer initial={[{name: 'DEFAULT', entries: []}]}/>);
        const bar = await screen.findByRole('group', {name: 'How to set Quiesce'});
        const nothing = within(bar).getByRole('button', {name: 'Nothing'});
        expect(nothing).toBeEnabled();
        fireEvent.click(nothing);
        expect(within(screen.getByRole('group', {name: 'How to set Quiesce'})).getByRole('button', {name: 'Nothing'})).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('Nothing done.')).toBeInTheDocument();
        // Clicked again, followed already: nothing changes.
        const before = JSON.stringify(design());
        fireEvent.click(within(screen.getByRole('group', {name: 'How to set Quiesce'})).getByRole('button', {name: 'Nothing'}));
        expect(within(screen.getByRole('group', {name: 'How to set Quiesce'})).getByRole('button', {name: 'Nothing'})).toHaveAttribute('aria-pressed', 'true');
        expect(JSON.stringify(design())).toBe(before);
    });

    describe('the cluster configuration: a section added', () => {
        const CLUSTER = {items: [
            {section: 'DEFAULT', option: 'nodes'},
            {section: 'ai', option: 'agent_url', required: true},
            {section: 'collector', option: 'server'},
            {section: 'hb', option: 'type', candidates: ['unicast', 'multicast'], required: true},
            {section: 'hb', option: 'timeout'},
            {section: 'stonith', option: 'type', required: true},
        ]};
        const renderCluster = (initial = [{name: 'DEFAULT', entries: []}, {name: 'hb#1', group: 'hb', type: 'unicast', entries: [{key: 'type', value: 'unicast'}]}]) =>
            render(<Designer initial={initial} kind="ccfg" namespace="" keywordsUrl={CLUSTER_URL} isRoot/>);
        const openAdd = async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Add a section'}));
            return screen.findByRole('group', {name: 'Sections of several, by a name'});
        };

        beforeEach(() => {
            answers[`${CLUSTER_URL}?driver=DEFAULT`] = json({items: [{section: 'DEFAULT', option: 'nodes'}]});
            answers[CLUSTER_URL] = json(CLUSTER);
            answers[`${CLUSTER_URL}?driver=hb.unicast`] = json({items: CLUSTER.items.filter((k) => k.section === 'hb')});
        });

        test('one of its own: a click adds it, its required keywords seeded, picked', async () => {
            answers[`${CLUSTER_URL}?section=ai`] = json({items: CLUSTER.items.filter((k) => k.section === 'ai')});
            renderCluster();
            await openAdd();
            const single = screen.getByRole('group', {name: 'Sections'});
            expect(within(single).getAllByRole('button').map((b) => b.textContent)).toEqual(['[ai]', '[collector]']);
            fireEvent.click(within(single).getByRole('button', {name: '[ai]'}));
            await waitFor(() => expect(sectionOf('ai')).toEqual({name: 'ai', group: 'ai', type: '', entries: [{key: 'agent_url', value: ''}]}));
            expect(screen.getByRole('list', {name: 'The keywords of ai'})).toBeInTheDocument();
        });

        test('one of several: by a name, checked, and a type among its candidates', async () => {
            renderCluster();
            const several = await openAdd();
            expect(within(several).getAllByRole('button').map((b) => b.textContent)).toEqual(['[hb#…]', '[stonith#…]']);
            fireEvent.click(within(several).getByRole('button', {name: '[hb#…]'}));
            expect(within(several).getByRole('button', {name: '[hb#…]'})).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByRole('button', {name: 'Add [hb#]'})).toBeDisabled();
            const name = screen.getByRole('textbox', {name: 'Name of the hb'});
            fireEvent.change(name, {target: {value: 'a b'}});
            expect(screen.getByText('A word: letters, digits, dot, dash or underscore.')).toBeInTheDocument();
            fireEvent.change(name, {target: {value: '1'}});
            expect(screen.getByText('[hb#1] is there already.')).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Add [hb#1]'})).toBeDisabled();
            fireEvent.change(name, {target: {value: '2'}});
            const type = screen.getByRole('combobox', {name: 'Type'});
            expect([...type.options].map((o) => o.value)).toEqual(['multicast', 'unicast']);
            fireEvent.change(type, {target: {value: 'unicast'}});
            fireEvent.click(screen.getByRole('button', {name: 'Add [hb#2]'}));
            await waitFor(() => expect(sectionOf('hb#2')).toMatchObject({name: 'hb#2', group: 'hb', type: 'unicast'}));
            expect(screen.getByRole('list', {name: 'The keywords of hb#2'})).toBeInTheDocument();
        });

        test('one of several choosing no driver: by a name alone, its keywords read by its section', async () => {
            answers[CLUSTER_URL] = json({items: [...CLUSTER.items, {section: 'arbitrator', option: 'uri'}]});
            answers[`${CLUSTER_URL}?section=arbitrator%23a1`] = json({items: [{section: 'arbitrator', option: 'uri', required: true}]});
            renderCluster();
            fireEvent.click(within(await openAdd()).getByRole('button', {name: '[arbitrator#…]'}));
            expect(screen.queryByRole('textbox', {name: 'Type'})).toBeNull();
            fireEvent.change(screen.getByRole('textbox', {name: 'Name of the arbitrator'}), {target: {value: 'a1'}});
            fireEvent.click(screen.getByRole('button', {name: 'Add [arbitrator#a1]'}));
            await waitFor(() => expect(sectionOf('arbitrator#a1')).toEqual({name: 'arbitrator#a1', group: 'arbitrator', type: '', entries: [{key: 'uri', value: ''}]}));
        });

        test('a type of no candidates typed; its keywords not read: said, nothing added', async () => {
            renderCluster();
            fireEvent.click(within(await openAdd()).getByRole('button', {name: '[stonith#…]'}));
            fireEvent.change(screen.getByRole('textbox', {name: 'Name of the stonith'}), {target: {value: 'n1'}});
            expect(screen.getByRole('button', {name: 'Add [stonith#n1]'})).toBeDisabled();
            fireEvent.change(screen.getByRole('textbox', {name: 'Type'}), {target: {value: 'callout'}});
            fireEvent.click(screen.getByRole('button', {name: 'Add [stonith#n1]'}));
            expect(await screen.findByRole('alert')).toHaveTextContent('not found');
            expect(sectionOf('stonith#n1')).toBeUndefined();
        });

        test('the sections there may be not read: why said; cancelled, back to the section shown', async () => {
            answers[CLUSTER_URL] = new Response('{"detail": "denied"}', {status: 403});
            renderCluster();
            fireEvent.click(screen.getByRole('button', {name: 'Add a section'}));
            expect(await screen.findByRole('alert')).toHaveTextContent('denied');
            expect(screen.queryByRole('group', {name: 'Sections of several, by a name'})).toBeNull();
            fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
            expect(screen.getByRole('list', {name: 'The keywords of DEFAULT'})).toBeInTheDocument();
        });
    });
});

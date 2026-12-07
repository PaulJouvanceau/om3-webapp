import {act, fireEvent, render, screen} from '@testing-library/react';
import {beforeEach, describe, expect, test, vi} from 'vitest';
import {KeysInstall} from '../KeysInstall';
import {postAction} from '../objectActions';
import {useClusterNodeOrder} from '../../hooks/useClusterNodeOrder';

vi.mock('../objectActions', async (importOriginal) => ({...(await importOriginal()), postAction: vi.fn()}));
vi.mock('../../hooks/useClusterNodeOrder', () => ({useClusterNodeOrder: vi.fn()}));
// The confirmation stands for itself: what is asked of it, the keys it lists, and its answer.
vi.mock('../ActionDialogManager', () => ({
    default: ({pendingAction, handleConfirm, onClose, target, names}) => (pendingAction ? (
        <div role="dialog" aria-label={`confirm ${pendingAction.action} of ${target}`}>
            {names && <p>{names.join(' ')}</p>}
            <button type="button" onClick={() => handleConfirm(pendingAction.action, {})}>Confirm</button>
            <button type="button" onClick={onClose}>Cancel</button>
        </div>
    ) : null),
}));

const choose = async (entry) => {
    fireEvent.click(screen.getByRole('button', {name: 'Reinstall'}));
    fireEvent.click(screen.getByRole('menuitem', {name: entry}));
};
const confirm = () => act(async () => fireEvent.click(screen.getByRole('button', {name: 'Confirm'})));

describe('KeysInstall', () => {
    beforeEach(() => {
        vi.mocked(postAction).mockReset().mockResolvedValue(null);
        vi.mocked(useClusterNodeOrder).mockReset().mockReturnValue(['n1', 'n2']);
    });

    test('none checked, on every node: all the keys installed again there, a request a node', async () => {
        render(<KeysInstall path="ns1/sec/tls"/>);
        await choose(/On every node \(2\)/);
        expect(screen.getByRole('dialog', {name: 'confirm key install of the keys of ns1/sec/tls on n1, n2'})).toBeInTheDocument();
        await confirm();
        expect(postAction).toHaveBeenCalledTimes(2);
        expect(postAction).toHaveBeenCalledWith({path: 'ns1/sec/tls', action: 'key install', node: 'n1', key: undefined, options: {}});
        expect(postAction).toHaveBeenCalledWith({path: 'ns1/sec/tls', action: 'key install', node: 'n2', key: undefined, options: {}});
    });

    test('keys checked, on a node: each of them installed again there, listed in the confirmation', async () => {
        render(<KeysInstall path="ns1/cfg/app" picked={['a.conf', 'b.conf']}/>);
        await choose('n2');
        expect(screen.getByRole('dialog', {name: 'confirm key install of 2 keys of ns1/cfg/app on n2'})).toHaveTextContent('a.conf b.conf');
        await confirm();
        expect(postAction).toHaveBeenCalledTimes(2);
        expect(postAction).toHaveBeenCalledWith(expect.objectContaining({node: 'n2', key: 'a.conf'}));
        expect(postAction).toHaveBeenCalledWith(expect.objectContaining({node: 'n2', key: 'b.conf'}));
    });

    test('the menu says what it installs: the keys checked, or all of them', () => {
        const {rerender} = render(<KeysInstall path="ns1/usr/alice" picked={['password']}/>);
        fireEvent.click(screen.getByRole('button', {name: 'Reinstall'}));
        expect(screen.getByText('The key checked')).toBeInTheDocument();
        rerender(<KeysInstall path="ns1/usr/alice"/>);
        expect(screen.getByText('All the keys')).toBeInTheDocument();
    });

    test('cancelled: nothing posted', () => {
        render(<KeysInstall path="ns1/sec/tls"/>);
        fireEvent.click(screen.getByRole('button', {name: 'Reinstall'}));
        fireEvent.click(screen.getByRole('menuitem', {name: 'n1'}));
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(postAction).not.toHaveBeenCalled();
    });

    test('the nodes not read yet, or disabled: the menu not offered', () => {
        vi.mocked(useClusterNodeOrder).mockReturnValue(null);
        const {rerender} = render(<KeysInstall path="ns1/sec/tls"/>);
        expect(screen.getByRole('button', {name: 'Reinstall'})).toBeDisabled();
        vi.mocked(useClusterNodeOrder).mockReturnValue(['n1']);
        rerender(<KeysInstall path="ns1/sec/tls" disabled/>);
        expect(screen.getByRole('button', {name: 'Reinstall'})).toBeDisabled();
    });

    test('a registry or a store, whose keys no volume installs: nothing, the nodes not even read', () => {
        const {container} = render(<KeysInstall path="ns1/registry/hub"/>);
        expect(container).toBeEmptyDOMElement();
        expect(useClusterNodeOrder).toHaveBeenCalledWith(false);
    });
});

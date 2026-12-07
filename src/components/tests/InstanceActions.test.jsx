import {act, fireEvent, render, screen} from '@testing-library/react';
import {beforeEach, describe, expect, test, vi} from 'vitest';
import {RefreshStatusButton, useActionRunner} from '../InstanceActions';
import {postAction} from '../objectActions';

vi.mock('../objectActions', async (importOriginal) => ({...(await importOriginal()), postAction: vi.fn()}));
// The confirmation stands for itself: here, what is asked of it and what it answers.
vi.mock('../ActionDialogManager', () => ({
    default: ({pendingAction, handleConfirm, onClose, target}) => (pendingAction ? (
        <div role="dialog" aria-label={`confirm ${pendingAction.action} of ${target}`}>
            <button type="button" onClick={() => handleConfirm(pendingAction.action, {force: true})}>Confirm</button>
            <button type="button" onClick={onClose}>Cancel</button>
        </div>
    ) : null),
}));

function Runner({onDone}) {
    const {ask, running, dialogs} = useActionRunner('ns1/svc/web');
    return (
        <>
            <button type="button" onClick={() => ask('stop', {targets: [{node: 'n1', rid: 'fs#1'}], subject: 'fs#1', onDone})}>Stop</button>
            <p>{running ? 'running' : 'idle'}</p>
            {dialogs}
        </>
    );
}

describe('useActionRunner', () => {
    beforeEach(() => vi.mocked(postAction).mockReset().mockResolvedValue(null));

    test('asked, confirmed: posted on its targets with the options chosen, then done', async () => {
        const onDone = vi.fn();
        render(<Runner onDone={onDone}/>);
        fireEvent.click(screen.getByRole('button', {name: 'Stop'}));
        expect(screen.getByRole('dialog', {name: 'confirm stop of fs#1'})).toBeInTheDocument();
        await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Confirm'})));
        expect(postAction).toHaveBeenCalledWith({path: 'ns1/svc/web', action: 'stop', node: 'n1', rid: 'fs#1', options: {force: true}});
        expect(onDone).toHaveBeenCalled();
        expect(screen.getByText('idle')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    test('asked, cancelled: closed, nothing posted', () => {
        render(<Runner/>);
        fireEvent.click(screen.getByRole('button', {name: 'Stop'}));
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(postAction).not.toHaveBeenCalled();
    });
});

describe('RefreshStatusButton', () => {
    beforeEach(() => vi.mocked(postAction).mockReset());

    test('the nodes refusing said, each with its status and reason, those it has; all done, the alert gone', async () => {
        vi.mocked(postAction)
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({status: 500, detail: 'broken'})
            .mockResolvedValueOnce({status: 403})
            .mockRejectedValueOnce(new Error('network down'));
        render(<RefreshStatusButton path="ns1/svc/web" nodes={['n1', 'n2', 'n3', 'n4']}/>);
        const button = screen.getByRole('button', {name: 'Refresh the status of all the instances'});
        await act(async () => fireEvent.click(button));
        expect(postAction).toHaveBeenCalledWith({path: 'ns1/svc/web', action: 'status', node: 'n1'}, {saysRefusal: true});
        expect(screen.getByRole('alert')).toHaveTextContent('Refresh refused: n2: HTTP 500 broken; n3: HTTP 403; n4: network down');
        vi.mocked(postAction).mockResolvedValue(null);
        await act(async () => fireEvent.click(button));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('one node: refreshed alone, named so; no node, no button', () => {
        const {rerender} = render(<RefreshStatusButton path="ns1/svc/web" nodes={['n1']}/>);
        expect(screen.getByRole('button', {name: 'Refresh the status'})).toBeInTheDocument();
        rerender(<RefreshStatusButton path="ns1/svc/web" nodes={[]}/>);
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
});

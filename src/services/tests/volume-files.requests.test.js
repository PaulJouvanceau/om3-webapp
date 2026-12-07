import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {
    deleteFile,
    downloadFile,
    isFileExists,
    listFiles,
    makeDirectory,
    readFileHead,
    requestUploadTicket,
    uploadFile,
} from '../volume-files.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
const FILES = '/api/node/name/n1/instance/path/ns1/vol/data/file';

describe('volume-files requests', () => {
    beforeEach(() => {
        localStorage.setItem('authToken', 'tok');
        global.fetch = vi.fn();
    });

    afterEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
    });

    test('listFiles lists a directory, entries without a type taken for files', async () => {
        fetch.mockResolvedValueOnce(json({items: [{name: 'a'}, {name: 'd', type: 'dir'}], truncated: true}));
        const list = await listFiles('ns1/vol/data', 'n1', 'etc');
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}?dir=etc`);
        expect(fetch.mock.calls[0][1]).toMatchObject({cache: 'no-cache'});
        expect(list).toEqual({items: [{type: 'file', name: 'a'}, {type: 'dir', name: 'd'}], truncated: true});
    });

    test('listFiles of an answer with no items: none, not truncated', async () => {
        fetch.mockResolvedValueOnce(json(null));
        expect(await listFiles('ns1/vol/data', 'n1')).toEqual({items: [], truncated: false});
        expect(fetch.mock.calls[0][0]).toBe(FILES);
    });

    test('listFiles refused: rejects with the status, not taken for a file there already', async () => {
        fetch.mockResolvedValueOnce(json({title: 'Not found', detail: 'no such volume'}, 404));
        const error = await listFiles('ns1/vol/data', 'n1').catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.status).toBe(404);
        expect(isFileExists(error)).toBe(false);
        expect(error.installed).toBe(false);
    });

    test('deleteFile sends a DELETE of the name in its directory', async () => {
        fetch.mockResolvedValueOnce(new Response(null, {status: 204}));
        await deleteFile('ns1/vol/data', 'n1', 'my file', 'etc');
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}?dir=etc&name=my%20file`);
        expect(fetch.mock.calls[0][1]).toMatchObject({method: 'DELETE'});
    });

    test('deleteFile refused rejects', async () => {
        fetch.mockResolvedValueOnce(json({title: 'Forbidden'}, 403));
        await expect(deleteFile('ns1/vol/data', 'n1', 'a')).rejects.toMatchObject({status: 403});
    });

    test('deleteFile refused with no word of why: the status said', async () => {
        fetch.mockResolvedValueOnce(new Response('', {status: 500}));
        await expect(deleteFile('ns1/vol/data', 'n1', 'a')).rejects.toMatchObject({message: 'HTTP 500', status: 500, exists: false});
    });

    test('makeDirectory POSTs to the directory address', async () => {
        fetch.mockResolvedValueOnce(new Response(null, {status: 201}));
        await makeDirectory('ns1/vol/data', 'n1', 'sub', 'etc');
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}/directory?dir=etc&name=sub`);
        expect(fetch.mock.calls[0][1]).toMatchObject({method: 'POST'});
    });

    test('makeDirectory refused with a 409 "File exists": isFileExists', async () => {
        fetch.mockResolvedValueOnce(json({title: 'File exists'}, 409));
        const error = await makeDirectory('ns1/vol/data', 'n1', 'sub').catch((e) => e);
        expect(isFileExists(error)).toBe(true);
    });

    test('requestUploadTicket refused with a 409 "Installed file": installed, not exists', async () => {
        fetch.mockResolvedValueOnce(json({title: 'Installed file'}, 409));
        const error = await requestUploadTicket('ns1/vol/data', 'n1', 'a', {replace: true}).catch((e) => e);
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}?name=a&replace=true`);
        expect(error).toMatchObject({status: 409, installed: true, exists: false});
    });

    test('requestDownloadTicket refused: readFileHead rejects before fetching the file', async () => {
        fetch.mockResolvedValueOnce(json({title: 'Gone'}, 410));
        await expect(readFileHead('ns1/vol/data', 'n1', 'a')).rejects.toMatchObject({status: 410});
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    test('readFileHead, the console port refusing the connection: rejects with where to accept its certificate', async () => {
        fetch.mockResolvedValueOnce(json({url: 'wss://node1:1215/x', ticket: 't1'}))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'));
        const error = await readFileHead('ns1/vol/data', 'n1', 'a').catch((e) => e);
        expect(error.message).toBe('the console port could not be reached');
        expect(error.certificateUrl).toBe('https://node1:1215/x');
    });

    test('readFileHead, the console port answering an error: rejects with its text and status', async () => {
        fetch.mockResolvedValueOnce(json({url: 'wss://node1:1215/x', ticket: 't1'}))
            .mockResolvedValueOnce(new Response(' no such file \n', {status: 404}));
        await expect(readFileHead('ns1/vol/data', 'n1', 'a')).rejects.toMatchObject({message: 'no such file', status: 404});
    });

    test('readFileHead, an error with no text: the status said', async () => {
        fetch.mockResolvedValueOnce(json({url: 'wss://node1:1215/x', ticket: 't1'}))
            .mockResolvedValueOnce(new Response('', {status: 500}));
        await expect(readFileHead('ns1/vol/data', 'n1', 'a')).rejects.toMatchObject({message: 'HTTP 500', status: 500});
    });

    test('downloadFile clicks a link to the https address of its ticket, then removes it', async () => {
        fetch.mockResolvedValueOnce(json({url: 'wss://node1:1215/dl', ticket: 't9'}));
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
            expect(document.body.contains(this)).toBe(true);
            expect(this.href).toBe('https://node1:1215/dl?ticket=t9');
            expect(this.rel).toBe('noopener');
        });
        await downloadFile('ns1/vol/data', 'n1', 'a', 'etc');
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}/download?dir=etc&name=a`);
        expect(click).toHaveBeenCalledTimes(1);
        expect(document.querySelector('a')).toBeNull();
    });
});

describe('uploadFile', () => {
    let xhr;

    class FakeXHR {
        constructor() {
            xhr = this;
            this.upload = {};
            this.headers = {};
            this.status = 0;
            this.responseText = '';
            this.open = vi.fn((method, url) => {
                this.method = method;
                this.url = url;
            });
            this.send = vi.fn((body) => {
                this.body = body;
                this.sent?.();
            });
            this.abort = vi.fn(() => this.onabort?.());
        }

        setRequestHeader(k, v) {
            this.headers[k] = v;
        }
    }

    const file = new File(['hello'], 'f.txt');
    let sent;

    beforeEach(() => {
        localStorage.setItem('authToken', 'tok');
        vi.stubGlobal('XMLHttpRequest', FakeXHR);
        global.fetch = vi.fn(async () => json({url: 'wss://node1:1215/up', ticket: 'tk'}));
        sent = new Promise((resolve) => {
            FakeXHR.prototype.sent = resolve;
        });
    });

    afterEach(() => {
        localStorage.clear();
        delete FakeXHR.prototype.sent;
        vi.unstubAllGlobals();
    });

    test('PUTs the file to the https address of its ticket, telling progress, resolving on success', async () => {
        const onProgress = vi.fn();
        const {done} = uploadFile('ns1/vol/data', 'n1', file, onProgress, {replace: true, dir: 'etc'});
        await sent;
        expect(fetch.mock.calls[0][0]).toBe(`${FILES}?dir=etc&name=f.txt&replace=true`);
        expect(xhr.method).toBe('PUT');
        expect(xhr.url).toBe('https://node1:1215/up?ticket=tk');
        expect(xhr.headers['Content-Type']).toBe('application/octet-stream');
        expect(xhr.body).toBe(file);
        xhr.upload.onprogress({lengthComputable: false, loaded: 1, total: 0});
        xhr.upload.onprogress({lengthComputable: true, loaded: 1, total: 4});
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(onProgress).toHaveBeenCalledWith(0.25);
        xhr.status = 201;
        xhr.onload();
        await expect(done).resolves.toBeUndefined();
    });

    test('a 409 "file exists" from the console port rejects as a file there already', async () => {
        const {done} = uploadFile('ns1/vol/data', 'n1', file);
        await sent;
        xhr.status = 409;
        xhr.responseText = 'file exists: f.txt\n';
        xhr.onload();
        const error = await done.catch((e) => e);
        expect(error.message).toBe('file exists: f.txt');
        expect(isFileExists(error)).toBe(true);
        expect(error.installed).toBe(false);
    });

    test('a 409 "installed file" rejects as installed; an empty error says its status', async () => {
        let up = uploadFile('ns1/vol/data', 'n1', file);
        await sent;
        xhr.status = 409;
        xhr.responseText = 'Installed file: f.txt';
        xhr.onload();
        await expect(up.done).rejects.toMatchObject({installed: true, exists: false, status: 409});

        sent = new Promise((resolve) => {
            FakeXHR.prototype.sent = resolve;
        });
        up = uploadFile('ns1/vol/data', 'n1', file);
        await sent;
        xhr.status = 500;
        xhr.responseText = '  ';
        xhr.onload();
        await expect(up.done).rejects.toMatchObject({message: 'HTTP 500', status: 500, exists: false});
    });

    test('a connection refused rejects with where to accept the certificate of the console port', async () => {
        const {done} = uploadFile('ns1/vol/data', 'n1', file);
        await sent;
        xhr.onerror();
        await expect(done).rejects.toMatchObject({
            message: 'the console port could not be reached',
            certificateUrl: 'https://node1:1215/up',
        });
    });

    test('aborted while sending: rejects with an AbortError', async () => {
        const up = uploadFile('ns1/vol/data', 'n1', file);
        await sent;
        up.abort();
        expect(xhr.abort).toHaveBeenCalled();
        await expect(up.done).rejects.toMatchObject({name: 'AbortError'});
    });

    test('aborted before the ticket came: nothing is sent', async () => {
        const up = uploadFile('ns1/vol/data', 'n1', file);
        up.abort();
        await expect(up.done).rejects.toMatchObject({name: 'AbortError'});
        expect(xhr.send).not.toHaveBeenCalled();
    });
});

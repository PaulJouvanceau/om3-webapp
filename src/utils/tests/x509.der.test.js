import {afterEach, describe, expect, test, vi} from 'vitest';
import {decodeCertificate, decodePemCertificates, fingerprint, formatName} from '../x509';

/*
 * Certificates written here, element by element, as DER: each case a certificate as
 * a CA could issue it, with the part the case is about.
 */
const bytes = (...parts) => parts.flatMap((p) => (typeof p === 'number' ? [p] : Array.from(p)));
const length = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff]);
const tlv = (tag, ...parts) => {
    const body = bytes(...parts);
    return [tag, ...length(body.length), ...body];
};
const seq = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
const int = (...values) => tlv(0x02, ...values);
const text = (value) => tlv(0x0c, ...new TextEncoder().encode(value));
const ascii = (tag, value) => tlv(tag, ...new TextEncoder().encode(value));
const oid = (dotted) => {
    const [a, b, ...rest] = dotted.split('.').map(Number);
    const out = [a * 40 + b];
    for (const n of rest) {
        const chunk = [n & 0x7f];
        for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80);
        out.push(...chunk);
    }
    return tlv(0x06, ...out);
};
const bitString = (...content) => tlv(0x03, 0x00, ...content);
const octets = (...content) => tlv(0x04, ...content);
const name = (...pairs) => seq(...pairs.map(([type, value]) => set(seq(oid(type), text(value)))));
const CN = '2.5.4.3';
const ED25519 = '1.3.101.112';

const certificate = ({
    version = [tlv(0xa0, int(2))],
    validity = [ascii(0x17, '260101000000Z'), ascii(0x17, '270101000000Z')],
    subject = name([CN, 'leaf']),
    key = seq(seq(oid(ED25519)), bitString(...new Array(32).fill(1))),
    signature = ED25519,
    extensions = [],
} = {}) => new Uint8Array(seq(
    seq(
        ...version,
        int(0x01),
        seq(oid(signature)),
        name([CN, 'ca']),
        seq(...validity),
        subject,
        key,
        ...(extensions.length ? [tlv(0xa3, seq(...extensions.map(([id, value]) => seq(oid(id), octets(...value)))))] : []),
    ),
    seq(oid(signature)),
    bitString(0x00),
));

describe('x509, certificates as a CA may write them', () => {
    afterEach(() => vi.unstubAllGlobals());

    test('a version 1 certificate: no extensions', () => {
        const cert = decodeCertificate(certificate({version: []}));
        expect(cert.version).toBe(1);
        expect(cert.extensions).toEqual({});
        expect(formatName(cert.subject)).toBe('CN=leaf');
    });

    test('UTCTime years from 50 in the 1900s; a time without seconds at the minute', () => {
        const cert = decodeCertificate(certificate({validity: [ascii(0x17, '9912312359Z'), ascii(0x18, '20500101000000Z')]}));
        expect(cert.notBefore.toISOString()).toBe('1999-12-31T23:59:00.000Z');
        expect(cert.notAfter.toISOString()).toBe('2050-01-01T00:00:00.000Z');
    });

    test('a time in a form not read: the certificate said broken', () => {
        expect(() => decodeCertificate(certificate({validity: [ascii(0x17, 'yesterday'), ascii(0x17, '270101000000Z')]})))
            .toThrow('unsupported time yesterday');
    });

    test('names, algorithms, curves and usages not known: told by their OID', () => {
        const cert = decodeCertificate(certificate({
            subject: name(['2.5.4.65', 'pseudo'], [CN, 'leaf']),
            signature: '1.2.3.4',
            key: seq(seq(oid('1.2.840.10045.2.1'), oid('1.2.3.5')), bitString(0x04)),
            extensions: [['2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1'), oid('1.2.3.6'))]],
        }));
        expect(formatName(cert.subject)).toBe('2.5.4.65=pseudo, CN=leaf');
        expect(cert.signatureAlgorithm).toBe('1.2.3.4');
        expect(cert.publicKey).toEqual({algorithm: 'EC', curve: '1.2.3.5'});
        expect(cert.extensions.extendedKeyUsage).toEqual(['TLS Web Server Authentication', '1.2.3.6']);
    });

    test('an EC key of explicit parameters: no curve named', () => {
        const cert = decodeCertificate(certificate({key: seq(seq(oid('1.2.840.10045.2.1'), seq(int(1))), bitString(0x04))}));
        expect(cert.publicKey).toEqual({algorithm: 'EC', curve: null});
    });

    test('an RSA modulus of zero: no bits', () => {
        const cert = decodeCertificate(certificate({key: seq(seq(oid('1.2.840.113549.1.1.1'), tlv(0x05)), bitString(...seq(int(0x00), int(0x03))))}));
        expect(cert.publicKey).toEqual({algorithm: 'RSA', bits: 0});
    });

    test('alternative names of every kind: email, URI, directory name, an IPv6 address of no zeros, others by their tag', () => {
        const cert = decodeCertificate(certificate({
            extensions: [['2.5.29.17', seq(
                ascii(0x81, 'ops@example.com'),
                ascii(0x86, 'https://example.com/'),
                tlv(0xa4, name(['2.5.4.10', 'OpenSVC'], [CN, 'dir'])),
                tlv(0x87, 0x20, 0x01, 0x0d, 0xb8, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6),
                tlv(0xa0, oid('1.2.3.4'), tlv(0xa0, text('x'))),
            )]],
        }));
        expect(cert.extensions.subjectAltName).toEqual([
            'email:ops@example.com',
            'URI:https://example.com/',
            'DirName:O=OpenSVC, CN=dir',
            'IP Address:2001:db8:1:2:3:4:5:6',
            '[0]',
        ]);
    });

    test.each([
        ['cut short of its header', [0x30], 'truncated DER'],
        ['cut short of its content', [0x30, 0x05, 0x00], 'truncated DER'],
        ['of an indefinite length', [0x30, 0x80, 0x00, 0x00], 'unsupported DER length'],
        ['of a length past four bytes', [0x30, 0x85, 1, 0, 0, 0, 0], 'unsupported DER length'],
    ])('DER %s: refused, said why', (_, der, error) => {
        expect(() => decodeCertificate(new Uint8Array(der))).toThrow(error);
        const pem = `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der))}\n-----END CERTIFICATE-----\n`;
        expect(decodePemCertificates(pem)).toEqual([{error}]);
    });

    test('no WebCrypto (plain http): no fingerprint', async () => {
        vi.stubGlobal('crypto', {});
        expect(await fingerprint(certificate())).toBeNull();
    });
});

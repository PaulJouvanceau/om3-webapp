import {render, screen, within} from "@testing-library/react";
import {afterEach, describe, expect, test, vi} from "vitest";
import CertificateDetails from "../CertificateDetails.jsx";
import {CA_PEM} from "../../utils/tests/certificates.fixture";

// Made by openssl with an empty subject, self-signed, its name in its alternative name alone.
const NAMELESS_PEM = `-----BEGIN CERTIFICATE-----
MIIBbzCCARWgAwIBAgIUITEVFZ6f4S+tlmZn/95vmRhhZbEwCgYIKoZIzj0EAwIw
ADAgFw0yNjEyMDQxNTU0MzdaGA8yMTI2MTExMDE1NTQzN1owADBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABFJqjj/bEFkV1WcqaEgYwcmgpR+Sab34Ec8pECBhzszz
KdN4UueRr5X71VBNapbxonrXvV/4D4Z4GtWzp0eGOhyjazBpMB0GA1UdDgQWBBQb
J52flssXPfXlLdQT2LN1LJPwLTAfBgNVHSMEGDAWgBQbJ52flssXPfXlLdQT2LN1
LJPwLTAPBgNVHRMBAf8EBTADAQH/MBYGA1UdEQQPMA2CC3N2Yy5leGFtcGxlMAoG
CCqGSM49BAMCA0gAMEUCIBJi0MYcZzL3b6YTC2mAifpN+u5zo1ickhey6cMAWCfa
AiEA/MKCfSxgsbFIwPtAi5itK+MPViYKxQkt3BSV+QlHw1g=
-----END CERTIFICATE-----
`;

/** The validity of the one certificate shown, and its tone. */
const validity = () => within(screen.getByRole("region", {name: "Certificate"})).getByText("Validity").nextElementSibling.firstChild;

describe("CertificateDetails, its validity by the date it is", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    // The authority of the fixtures: valid from 2026-10-19 to 2126-09-25.
    test.each([
        ["2026-01-01T00:00:00Z", /^Not yet valid$/i, "text-state-warn"],
        ["2126-10-01T00:00:00Z", /^Expired$/i, "text-state-down"],
        ["2126-09-01T00:00:00Z", /24 days/, "text-state-warn"],
        ["2100-01-01T00:00:00Z", /days/, "text-state-up"],
    ])("on %s: %s", (now, text, tone) => {
        vi.useFakeTimers({toFake: ["Date"]});
        vi.setSystemTime(new Date(now));
        render(<CertificateDetails text={CA_PEM}/>);
        expect(validity()).toHaveTextContent(text);
        expect(validity()).toHaveClass(tone);
    });

    test("a subject and an issuer left empty: a dash for each, not a blank", () => {
        render(<CertificateDetails text={NAMELESS_PEM}/>);
        const certificate = screen.getByRole("region", {name: "Certificate"});
        expect(within(certificate).getByText("Subject").nextElementSibling).toHaveTextContent(/^–$/);
        expect(within(certificate).getByText("Issuer").nextElementSibling).toHaveTextContent(/^–$/);
    });

    test("no WebCrypto, as on plain http: no fingerprint told", async () => {
        vi.stubGlobal("crypto", {});
        render(<CertificateDetails text={CA_PEM}/>);
        const certificate = screen.getByRole("region", {name: "Certificate"});
        // The hashing settled, none to tell.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(within(certificate).queryByText("SHA-256 fingerprint")).not.toBeInTheDocument();
    });
});

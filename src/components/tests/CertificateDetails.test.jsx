import {render, screen, within} from "@testing-library/react";
import CertificateDetails from "../CertificateDetails.jsx";
import {CA_PEM, LEAF_PEM, ODD_PEM} from "../../utils/tests/certificates.fixture";

const BROKEN = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";

describe("CertificateDetails", () => {
    test("a chain told one by one, numbered; an authority its curve, a server its key bits", async () => {
        render(<CertificateDetails text={LEAF_PEM + CA_PEM}/>);
        const leaf = screen.getByRole("region", {name: "Certificate 1 of 2"});
        const ca = screen.getByRole("region", {name: "Certificate 2 of 2"});
        expect(leaf).toHaveTextContent("RSA 2048 bits");
        expect(ca).toHaveTextContent("EC P-256");
        expect(ca).toHaveTextContent("Certificate authority");
        expect(ca).toHaveTextContent("CA:TRUE, pathlen:0");
        expect(await within(leaf).findByText("SHA-256 fingerprint")).toBeInTheDocument();
    });

    test("a key of neither bits nor curve told by its algorithm alone", () => {
        render(<CertificateDetails text={ODD_PEM}/>);
        const certificate = screen.getByRole("region", {name: "Certificate"});
        const key = within(certificate).getByText("Public key").nextElementSibling;
        expect(key).toHaveTextContent(/^Ed25519$/);
        expect(certificate).toHaveTextContent("O=OpenSVC, CN=日本");
    });

    test("a block that does not decode said so, the others still shown", () => {
        render(<CertificateDetails text={BROKEN + CA_PEM}/>);
        expect(screen.getByRole("alert")).toHaveTextContent(/^Certificate 1 could not be decoded: .+/);
        expect(screen.getByRole("region", {name: "Certificate 2 of 2"})).toHaveTextContent("CN=Test CA");
    });
});

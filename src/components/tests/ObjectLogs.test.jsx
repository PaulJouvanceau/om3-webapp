import {render, screen} from "@testing-library/react";
import {describe, expect, test, vi} from "vitest";
import "../../i18n";
import {ObjectLogs} from "../ObjectLogs";

const shown = vi.hoisted(() => ({props: null}));
vi.mock("../LogsViewer", () => ({
    default: (props) => {
        shown.props = props;
        return <div data-testid="logs"/>;
    },
}));

describe("ObjectLogs", () => {
    test("no instance to read: said so, nothing read", () => {
        shown.props = null;
        render(<ObjectLogs path="ns1/svc/web" nodes={[]}/>);
        expect(screen.getByText("No instance to read the logs of.")).toBeInTheDocument();
        expect(screen.queryByTestId("logs")).toBeNull();
        expect(shown.props).toBeNull();
    });

    test("the logs of the object on its nodes, those of its orchestration only when one is given", () => {
        render(<ObjectLogs path="ns1/svc/web" nodes={["n1", "n2"]} filters={["RID=fs#1"]} orchestration="o-1"/>);
        expect(shown.props).toMatchObject({
            type: "instance",
            nodenames: ["n1", "n2"],
            namespace: "ns1",
            kind: "svc",
            instanceName: "web",
            filters: ["RID=fs#1", "ORCHESTRATION_ID=o-1"],
        });
    });
});

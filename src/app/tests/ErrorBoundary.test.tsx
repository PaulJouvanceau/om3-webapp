import { describe, expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "../ErrorBoundary";

const broken = { value: true, thrown: new Error("boom") as unknown };
function Part() {
  if (broken.value) throw broken.thrown;
  return <p>the part</p>;
}

describe("ErrorBoundary", () => {
  test("an error held in its place, what is beside it still there; displayed on a new try", () => {
    broken.value = true;
    render(
      <>
        <p>beside</p>
        <ErrorBoundary>
          <Part />
        </ErrorBoundary>
      </>,
    );
    expect(screen.getByText("beside")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This part of the page could not be displayed: boom");
    // Failing again: still said.
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    broken.value = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("the part")).toBeInTheDocument();
  });

  test("another thing displayed: the error of the former gone; the same one, still said", () => {
    broken.value = true;
    const at = (key: string) => (
      <ErrorBoundary resetKey={key}>
        <Part />
      </ErrorBoundary>
    );
    const { rerender } = render(at("/pools"));
    broken.value = false;
    rerender(at("/pools"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rerender(at("/nodes"));
    expect(screen.getByText("the part")).toBeInTheDocument();
  });

  test("nothing in its place when asked so; what is thrown no Error, said as text", () => {
    broken.value = true;
    const { container, unmount } = render(
      <ErrorBoundary fallback={null}>
        <Part />
      </ErrorBoundary>,
    );
    expect(container).toBeEmptyDOMElement();
    unmount();
    broken.thrown = "plain text";
    render(
      <ErrorBoundary>
        <Part />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("displayed: plain text");
  });
});

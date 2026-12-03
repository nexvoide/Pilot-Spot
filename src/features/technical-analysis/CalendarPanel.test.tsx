import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { CalendarPanel } from "./CalendarPanel";
import type { CalendarResult } from "../../../shared/market-calendar";
const now = Date.UTC(2026, 11, 3, 12);
describe("event calendar presentation", () => {
  it("labels saved dates as a backup rather than a live calendar", () => {
    const data: CalendarResult = {
      status: "backup",
      asOf: now,
      coverage: "Selected releases",
      sources: [],
      events: [
        {
          id: "jobs",
          name: "Employment Situation",
          time: Date.UTC(2026, 11, 4, 13, 30),
          source: "https://www.bls.gov/schedule/",
          verifiedAt: now,
          provider: "BLS",
          provenance: "verified",
        },
      ],
    };
    render(
      <MemoryRouter>
        <CalendarPanel
          data={data}
          pending={false}
          error={false}
          fetching={false}
          now={now}
          onRefresh={() => {}}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Saved dates available")).toBeInTheDocument();
    expect(screen.getByText(/Saved schedule · verified/)).toBeInTheDocument();
    expect(
      screen.queryByText("Official feeds checked"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Official source for Employment Situation",
      }),
    ).toHaveAttribute("href", "https://www.bls.gov/schedule/");
  });
  it("does not imply a clear event calendar when feeds and backups are unavailable", () => {
    render(
      <MemoryRouter>
        <CalendarPanel
          data={{
            status: "unavailable",
            asOf: now,
            coverage: "Selected",
            sources: [],
            events: [],
          }}
          pending={false}
          error={false}
          fetching={false}
          now={now}
          onRefresh={() => {}}
        />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(/does not mean there is no upcoming event risk/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/No covered release was found/),
    ).not.toBeInTheDocument();
  });
});

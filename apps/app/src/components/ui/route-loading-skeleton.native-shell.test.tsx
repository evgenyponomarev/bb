// @vitest-environment jsdom

import { PAGE_LOADING_SELECTOR } from "@bb/mobile-bridge";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThreadTimelineLoadingSkeleton } from "@/components/thread/timeline/ThreadTimelineLoadingSkeleton";
import { RouteLoadingSkeleton } from "./route-loading-skeleton";

afterEach(cleanup);

describe("loading skeletons in the mobile app", () => {
  it.each([
    ["route", <RouteLoadingSkeleton isBoundedPane={false} variant="thread" />],
    ["timeline", <ThreadTimelineLoadingSkeleton />],
  ])("lets the native shell see that the %s is loading", (_, skeleton) => {
    const { container } = render(skeleton);
    expect(container.querySelector(PAGE_LOADING_SELECTOR)).not.toBeNull();
  });
});

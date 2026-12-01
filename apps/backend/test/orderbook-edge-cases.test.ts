import { describe, expect, it } from "vitest";

import {
  computeMatches,
  revertOrdersForFailedTrade,
  type MatchOrder,
} from "../src/services/orderbook-matching.js";

function makeOrder(
  id: string,
  side: "BUY" | "SELL",
  price: number,
  quantity: number,
  overrides: Partial<MatchOrder> = {},
): MatchOrder {
  return {
    id,
    side,
    price,
    quantity,
    remaining: quantity,
    status: "OPEN",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("Order matching edge cases", () => {
  it("does not match non-crossing prices", () => {
    const buy = makeOrder("b1", "BUY", 90, 2);
    const sell = makeOrder("s1", "SELL", 100, 2);

    const result = computeMatches(buy, [sell]);

    expect(result.trades).toHaveLength(0);
    expect(result.updatedOrders.get("b1")).toEqual(buy);
    expect(result.updatedOrders.get("s1")).toEqual(sell);
  });

  it("prioritizes the lowest ask price", () => {
    const buy = makeOrder("b1", "BUY", 105, 3);
    const expensive = makeOrder("s1", "SELL", 100, 2);
    const cheapest = makeOrder("s2", "SELL", 90, 2);
    const middle = makeOrder("s3", "SELL", 95, 2);

    const { trades, updatedOrders } = computeMatches(
      buy,
      [expensive, cheapest, middle],
    );

    expect(trades.map(t => t.sellOrderId))
      .toEqual(["s2", "s3"]);

    expect(trades.map(t => t.quantity))
      .toEqual([2, 1]);

    expect(updatedOrders.get("s1")?.remaining).toBe(2);
  });

  it("prioritizes the highest bid for incoming sells", () => {
    const sell = makeOrder("s1", "SELL", 90, 1);
    const low = makeOrder("b1", "BUY", 95, 1);
    const high = makeOrder("b2", "BUY", 105, 1);

    const { trades } = computeMatches(sell, [low, high]);

    expect(trades).toHaveLength(1);
    expect(trades[0].buyOrderId).toBe("b2");
    expect(trades[0].price).toBe(105);
  });

  it("uses FIFO priority at the same price", () => {
    const buy = makeOrder("b1", "BUY", 100, 1);

    const newer = makeOrder("s1", "SELL", 100, 1, {
      createdAt: new Date("2026-01-01T00:00:02Z"),
    });

    const older = makeOrder("s2", "SELL", 100, 1, {
      createdAt: new Date("2026-01-01T00:00:01Z"),
    });

    const { trades } = computeMatches(buy, [newer, older]);

    expect(trades).toHaveLength(1);
    expect(trades[0].sellOrderId).toBe("s2");
  });

  it("handles an empty order book", () => {
    const buy = makeOrder("b1", "BUY", 100, 5);

    const { trades, updatedOrders } = computeMatches(buy, []);

    expect(trades).toHaveLength(0);
    expect(updatedOrders.get("b1")).toEqual(buy);
  });

  it("skips fully filled maker orders", () => {
    const buy = makeOrder("b1", "BUY", 100, 2);

    const filled = makeOrder("s1", "SELL", 90, 2, {
      remaining: 0,
      status: "FILLED",
    });

    const open = makeOrder("s2", "SELL", 95, 2);

    const { trades } = computeMatches(buy, [filled, open]);

    expect(trades).toHaveLength(1);
    expect(trades[0].sellOrderId).toBe("s2");
  });

  it("does not mutate input orders", () => {
    const buy = makeOrder("b1", "BUY", 100, 2);
    const sell = makeOrder("s1", "SELL", 95, 2);

    const originalBuy = { ...buy };
    const originalSell = { ...sell };

    computeMatches(buy, [sell]);

    expect(buy).toEqual(originalBuy);
    expect(sell).toEqual(originalSell);
  });

  it("conserves matched quantities", () => {
    const buy = makeOrder("b1", "BUY", 100, 5);
    const sellA = makeOrder("s1", "SELL", 90, 3);
    const sellB = makeOrder("s2", "SELL", 95, 4);

    const { trades, updatedOrders } = computeMatches(
      buy,
      [sellA, sellB],
    );

    const total = trades.reduce(
      (sum, trade) => sum + trade.quantity,
      0,
    );

    const buyRemaining = updatedOrders.get("b1")!.remaining;

    const sellRemaining =
      updatedOrders.get("s1")!.remaining +
      updatedOrders.get("s2")!.remaining;

    expect(total).toBe(5);
    expect(total + buyRemaining).toBe(5);
    expect(total + sellRemaining).toBe(7);
  });

  it("caps rollback quantities at original order size", () => {
    const buy = makeOrder("b1", "BUY", 100, 2, {
      remaining: 0,
      status: "FILLED",
    });

    const sell = makeOrder("s1", "SELL", 100, 2, {
      remaining: 0,
      status: "FILLED",
    });

    const restored = revertOrdersForFailedTrade(buy, sell, 5);

    expect(restored.buyOrder.remaining).toBe(2);
    expect(restored.sellOrder.remaining).toBe(2);
    expect(restored.buyOrder.status).toBe("OPEN");
    expect(restored.sellOrder.status).toBe("OPEN");
  });
});

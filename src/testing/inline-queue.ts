import type { Clock, DeliveryOutcome, TurnEvent, TurnQueue } from '../engine';

/** Handles one delivery, as the turns consumer does. */
export type Consumer = (event: TurnEvent) => Promise<DeliveryOutcome>;

/** The queue's time: a clock, and a wait until a delayed redelivery is due; `FixedClock` passes the wait at once. */
export interface QueueTimer extends Clock {
  sleep(milliseconds: number): Promise<void>;
}

const realTime: QueueTimer = {
  now: () => new Date(),
  sleep: (milliseconds) =>
    new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    }),
};

interface Pending {
  readonly event: TurnEvent;
  readonly dueAt: number;
}

/** How a drain delivers each event. */
export interface DrainOptions {
  /** Deliveries of every event, as at-least-once delivery may repeat it. */
  readonly copies?: number;
  /** Runs the copies of one event at the same time instead of one after the other. */
  readonly concurrent?: boolean;
  /** Fails the drain instead of looping for ever. */
  readonly maxDeliveries?: number;
}

/** What a drain did. */
export interface DrainReport {
  readonly deliveries: number;
  /** Deliveries that threw; their events were delivered again. */
  readonly crashed: number;
  /** Deliveries that asked to be retried; their events were delivered again. */
  readonly retried: number;
}

/**
 * A queue that delivers in the test's own process. Like Forge, it redelivers an event whose
 * consumer threw at once and one whose consumer asked for a retry once `afterSeconds` have passed
 * on its timer, real time unless a test hands in a `FixedClock`; it can also drop pushes and
 * repeat deliveries.
 */
export class InlineQueue implements TurnQueue {
  private readonly pending: Pending[] = [];
  private readonly accepted: TurnEvent[] = [];
  private readonly lost: TurnEvent[] = [];
  private readonly timer: QueueTimer;
  private dropBudget = 0;

  constructor(timer: QueueTimer = realTime) {
    this.timer = timer;
  }

  push(events: readonly TurnEvent[]): Promise<void> {
    for (const event of events) {
      if (this.dropBudget > 0) {
        this.dropBudget -= 1;
        this.lost.push(event);
      } else {
        this.accepted.push(event);
        this.pending.push({ event, dueAt: this.timer.now().getTime() });
      }
    }
    return Promise.resolve();
  }

  /** Drops the next `count` pushed events, as a push lost after the outbox write. */
  dropNextPushes(count: number): void {
    this.dropBudget += count;
  }

  /** Every event the queue accepted. */
  get pushed(): readonly TurnEvent[] {
    return [...this.accepted];
  }

  /** Every event the queue dropped. */
  get dropped(): readonly TurnEvent[] {
    return [...this.lost];
  }

  /** Events waiting for delivery, due or not. */
  get waiting(): readonly TurnEvent[] {
    return this.pending.map((entry) => entry.event);
  }

  /** Delivers until no event is left, each when it is due, waiting on the timer for the next one. */
  async drain(consumer: Consumer, options: DrainOptions = {}): Promise<DrainReport> {
    const copies = options.copies ?? 1;
    const maxDeliveries = options.maxDeliveries ?? 200;
    let deliveries = 0;
    let crashed = 0;
    let retried = 0;

    const deliver = async (event: TurnEvent): Promise<number | null> => {
      deliveries += 1;
      if (deliveries > maxDeliveries) {
        throw new Error(`the queue did not settle within ${maxDeliveries} deliveries`);
      }
      try {
        const outcome = await consumer(event);
        if (outcome.status === 'done') return null;
        retried += 1;
        return outcome.afterSeconds * 1000;
      } catch {
        crashed += 1;
        return 0;
      }
    };

    for (let next = this.takeEarliest(); next !== undefined; next = this.takeEarliest()) {
      const { event, dueAt } = next;
      const wait = dueAt - this.timer.now().getTime();
      if (wait > 0) await this.timer.sleep(wait);
      const delays: (number | null)[] = [];
      if (options.concurrent === true) {
        delays.push(...(await Promise.all(Array.from({ length: copies }, () => deliver(event)))));
      } else {
        for (let copy = 0; copy < copies; copy += 1) delays.push(await deliver(event));
      }
      const again = delays.filter((delay) => delay !== null);
      if (again.length > 0) {
        this.pending.push({ event, dueAt: this.timer.now().getTime() + Math.max(...again) });
      }
    }
    return { deliveries, crashed, retried };
  }

  private takeEarliest(): Pending | undefined {
    const due = Math.min(...this.pending.map((entry) => entry.dueAt));
    const index = this.pending.findIndex((entry) => entry.dueAt === due);
    return index < 0 ? undefined : this.pending.splice(index, 1)[0];
  }
}

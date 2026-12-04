import type { DeliveryOutcome, TurnEvent, TurnQueue } from '../engine';

/** Handles one delivery, as the turns consumer does. */
export type Consumer = (event: TurnEvent) => Promise<DeliveryOutcome>;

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
 * consumer threw or asked for a retry; it can also drop pushes and repeat deliveries.
 */
export class InlineQueue implements TurnQueue {
  private readonly pending: TurnEvent[] = [];
  private readonly accepted: TurnEvent[] = [];
  private readonly lost: TurnEvent[] = [];
  private dropBudget = 0;

  push(events: readonly TurnEvent[]): Promise<void> {
    for (const event of events) {
      if (this.dropBudget > 0) {
        this.dropBudget -= 1;
        this.lost.push(event);
      } else {
        this.accepted.push(event);
        this.pending.push(event);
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

  /** Events waiting for delivery. */
  get waiting(): readonly TurnEvent[] {
    return [...this.pending];
  }

  /** Delivers until no event is left. */
  async drain(consumer: Consumer, options: DrainOptions = {}): Promise<DrainReport> {
    const copies = options.copies ?? 1;
    const maxDeliveries = options.maxDeliveries ?? 200;
    let deliveries = 0;
    let crashed = 0;
    let retried = 0;

    const deliver = async (event: TurnEvent): Promise<'done' | 'again'> => {
      deliveries += 1;
      if (deliveries > maxDeliveries) {
        throw new Error(`the queue did not settle within ${maxDeliveries} deliveries`);
      }
      try {
        const outcome = await consumer(event);
        if (outcome.status === 'done') return 'done';
        retried += 1;
        return 'again';
      } catch {
        crashed += 1;
        return 'again';
      }
    };

    for (let event = this.pending.shift(); event !== undefined; event = this.pending.shift()) {
      const current = event;
      const results: ('done' | 'again')[] = [];
      if (options.concurrent === true) {
        results.push(
          ...(await Promise.all(Array.from({ length: copies }, () => deliver(current)))),
        );
      } else {
        for (let copy = 0; copy < copies; copy += 1) results.push(await deliver(current));
      }
      if (results.includes('again')) this.pending.push(current);
    }
    return { deliveries, crashed, retried };
  }
}

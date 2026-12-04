import type {
  CardStatus,
  CollabNotice,
  DecisionPage,
  LensObject,
  ModelCall,
  ModelOutcome,
  ModelPing,
  ObjectId,
  PublishOutcome,
  ReaderCheck,
  SeatLens,
} from '../domain';
import type { Clock, DecisionPublisher, LensSource, ModelAdapter, Notifier } from '../engine';

/** A clock that moves only when the test moves it. */
export class FixedClock implements Clock {
  private current: number;

  constructor(start: string = '2026-12-05T09:00:00.000Z') {
    this.current = Date.parse(start);
  }

  now(): Date {
    return new Date(this.current);
  }

  advance(milliseconds: number): void {
    this.current += milliseconds;
  }

  /** Passes a wait at once by moving the clock, so a queue on this clock redelivers after a delay without real time. */
  sleep(milliseconds: number): Promise<void> {
    this.advance(milliseconds);
    return Promise.resolve();
  }
}

/** A model that answers from a script and records every call; a spent script reports a provider error. */
export class ScriptedModel implements ModelAdapter {
  readonly calls: ModelCall[] = [];
  private readonly script: ModelOutcome[];
  private readonly pings: ModelPing;

  constructor(
    script: readonly ModelOutcome[],
    pings: ModelPing = { routes: [], activeCheckSet: null },
  ) {
    this.script = [...script];
    this.pings = pings;
  }

  call(call: ModelCall): Promise<ModelOutcome> {
    this.calls.push(call);
    const next = this.script.shift();
    return Promise.resolve(
      next ?? {
        status: 'provider-error',
        route: 'replay',
        code: 'script-spent',
        retryAfterSeconds: 60,
      },
    );
  }

  ping(): Promise<ModelPing> {
    return Promise.resolve(this.pings);
  }
}

/** A lens source over fixed objects, readable by the present reader as listed, a comment through its work item and a restricted comment never; its card is present when an object has kind `card`. */
export class FixtureLensSource implements LensSource {
  private readonly objects: readonly LensObject[];
  private readonly readable: ReadonlySet<ObjectId>;
  private readonly cardStatus: CardStatus;

  constructor(
    objects: readonly LensObject[],
    readable: readonly ObjectId[],
    noCard: Exclude<CardStatus, 'present'> = 'missing',
  ) {
    this.objects = objects;
    this.readable = new Set(readable);
    this.cardStatus = objects.some((object) => object.kind === 'card') ? 'present' : noCard;
  }

  read(): Promise<SeatLens> {
    return Promise.resolve({ objects: structuredClone(this.objects), cardStatus: this.cardStatus });
  }

  readableBy(objects: readonly ReaderCheck[]): Promise<readonly ObjectId[]> {
    return Promise.resolve(
      objects
        .filter(
          ({ objectId, restricted, parentWorkItemKey }) =>
            !restricted &&
            this.readable.has(parentWorkItemKey === null ? objectId : `jira:${parentWorkItemKey}`),
        )
        .map(({ objectId }) => objectId),
    );
  }
}

/** A notifier that keeps every notice. */
export class RecordingNotifier implements Notifier {
  readonly notices: CollabNotice[] = [];

  notify(notice: CollabNotice): Promise<void> {
    this.notices.push(notice);
    return Promise.resolve();
  }
}

/** A publisher that keeps every page and answers as told. */
export class RecordingPublisher implements DecisionPublisher {
  readonly pages: DecisionPage[] = [];
  private readonly answer: (page: DecisionPage) => PublishOutcome;

  constructor(
    answer: (page: DecisionPage) => PublishOutcome = (page) => ({
      status: 'published',
      pageId: page.pageId ?? `page-${page.collabId}`,
      pageVersion: page.collabVersion,
      url: `https://example.invalid/wiki/pages/${page.collabId}`,
    }),
  ) {
    this.answer = answer;
  }

  publish(page: DecisionPage): Promise<PublishOutcome> {
    this.pages.push(page);
    return Promise.resolve(this.answer(page));
  }
}

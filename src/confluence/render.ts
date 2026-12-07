import type { DecisionPage, PageClaim, PageDecision, PageGap, PageLink } from '../domain';

/** Content property key storing the collab id and version written on a Confluence decision page. */
export const decisionPropertyKey = 'breakoutbubble_decision';

/** Stored metadata for idempotent version-checked Confluence decision page updates. */
export interface DecisionPageMeta {
  readonly collabId: string;
  readonly collabVersion: number;
}

/** Escapes dynamic text for Confluence XHTML storage format. */
export const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Allows only `https:`, `http:` or site-relative `/` links in rendered HTML. */
export const safeHref = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
};

const renderLink = (link: PageLink): string => {
  const href = safeHref(link.url);
  const label = escapeXml(link.title);
  if (href === null) return `<span>${label}</span>`;
  return `<a href="${escapeXml(href)}">${label}</a>`;
};

const renderCitations = (citations: readonly PageLink[]): string => {
  if (citations.length === 0) return '';
  return ` <span data-bb-role="citations">(${citations.map(renderLink).join(', ')})</span>`;
};

const renderClaim = (claim: PageClaim): string => {
  if (claim.visibility === 'withheld') {
    return '<li><em>withheld</em></li>';
  }
  return `<li>${escapeXml(claim.text)}${renderCitations(claim.citations)}</li>`;
};

const renderGap = (gap: PageGap): string => {
  if (gap.visibility === 'withheld') {
    return '<li><em>withheld</em></li>';
  }
  return `<li><strong>caught by ${escapeXml(gap.caughtBy)}</strong> [${escapeXml(gap.status)}]: ${escapeXml(gap.text)}${renderCitations(gap.citations)}</li>`;
};

const renderOutcome = (decision: PageDecision, seatNames: { A: string; B: string }): string => {
  if (decision.choice === 'A') return `${seatNames.A} (Seat A): ${decision.positions.A}`;
  if (decision.choice === 'B') return `${seatNames.B} (Seat B): ${decision.positions.B}`;
  return decision.ownText !== null && decision.ownText.trim() !== ''
    ? `Own decision: ${decision.ownText}`
    : 'Own decision';
};

/** Parses the recorded `collabVersion` marker from a Confluence storage-format body, if present. */
export const readBodyCollabVersion = (storage: string, collabId: string): number | null => {
  const expected = `Breakout ${escapeXml(collabId)} · Version `;
  const start = storage.indexOf(expected);
  if (start === -1) return null;
  const tail = storage.slice(start + expected.length);
  const match = /^(\d+)/.exec(tail);
  if (match === null) return null;
  const parsed = Number(match[1]);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

/**
 * Renders a `DecisionPage` into Confluence XHTML storage format.
 * Cited objects are rendered strictly as links (never excerpts) and withheld items only as `withheld`.
 */
export const renderDecisionPage = (page: DecisionPage): string => {
  const seatA = page.positions.A;
  const seatB = page.positions.B;
  const seatNames = { A: seatA.seatName, B: seatB.seatName };
  const parts: string[] = [];

  parts.push(
    `<p><strong>Work item:</strong> ${escapeXml(page.workItemKey)} — ${escapeXml(page.workItemSummary)}</p>`,
  );
  parts.push(
    `<p>Breakout ${escapeXml(page.collabId)} · Version ${String(page.collabVersion)}${page.replayed ? ' · <strong>Recorded replay</strong>' : ''}</p>`,
  );

  if (page.replayed) {
    parts.push(
      '<p><em>This breakout is a recorded run replayed through live citation and sharing checks.</em></p>',
    );
  }

  parts.push('<h2>Positions</h2>');
  for (const [seatId, position] of [
    ['A', seatA],
    ['B', seatB],
  ] as const) {
    parts.push(`<h3>Seat ${seatId}: ${escapeXml(position.seatName)}</h3>`);
    parts.push(`<p><strong>Stance:</strong> ${escapeXml(position.stance)}</p>`);
    parts.push(
      position.claims.length === 0
        ? '<p>No claims recorded.</p>'
        : `<ul>${position.claims.map(renderClaim).join('')}</ul>`,
    );
  }

  parts.push('<h2>Cross-review gaps</h2>');
  parts.push(
    page.gaps.length === 0
      ? '<p>No gaps raised.</p>'
      : `<ul>${page.gaps.map(renderGap).join('')}</ul>`,
  );

  parts.push('<h2>Decisions</h2>');
  if (page.decisions.length === 0) {
    parts.push('<p>No escalated decisions were required.</p>');
  } else {
    const rows = page.decisions.map((decision) => {
      const outcome = renderOutcome(decision, seatNames);
      const reopen =
        decision.reopenReason !== null
          ? `<br/><em>Reopen reason: ${escapeXml(decision.reopenReason)}</em>`
          : '';
      return (
        '<tr>' +
        `<td>${escapeXml(decision.title)}${reopen}</td>` +
        `<td>${escapeXml(decision.positions.A)}</td>` +
        `<td>${escapeXml(decision.positions.B)}</td>` +
        `<td>${escapeXml(outcome)}</td>` +
        `<td>${escapeXml(decision.owner)}</td>` +
        `<td>${escapeXml(decision.decidedBy)}</td>` +
        '</tr>'
      );
    });
    parts.push(
      '<table><thead><tr>' +
        '<th>Decision</th>' +
        `<th>${escapeXml(seatA.seatName)} (A)</th>` +
        `<th>${escapeXml(seatB.seatName)} (B)</th>` +
        '<th>Outcome</th>' +
        '<th>Owner</th>' +
        '<th>Decided by</th>' +
        `</tr></thead><tbody>${rows.join('')}</tbody></table>`,
    );
  }

  return parts.join('');
};

// Popup placement — one rule for every antd Select / DatePicker in the kernel.
// A dropdown is an OVERLAY: it is portalled to <body> (popupContainer.js) and positioned against the viewport, and it never
// changes the layout of the page, modal or drawer it was opened from — no padding added, no height grown, no scroll moved.
// It opens BELOW its field; only when the viewport has no room below does antd flip it above (adjustY) or nudge it inside
// the viewport (shiftY). (Before 30 Nov 2026 a helper, ensureRoomBelow, padded and scrolled the field's panel so the list
// could always open downward — that left permanent blank space under modals and <main> and made the page jump: owner bug,
// proven by tests/ui_dropdown_overlay.spec.py.)
import { getPopupContainer } from './popupContainer';

// htmlRegion 'visible' = room is measured against the screen (not the nearest scroll panel), so a list flips up only when the screen
// itself has no room below the field.
const FIT = { overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true }, htmlRegion: 'visible', dynamicInset: true };
export const PLACEMENTS = {
  bottomLeft: { ...FIT, points: ['tl', 'bl'], offset: [0, 4] },
  bottomRight: { ...FIT, points: ['tr', 'br'], offset: [0, 4] },
  topLeft: { ...FIT, points: ['bl', 'tl'], offset: [0, -4] },
  topRight: { ...FIT, points: ['br', 'tr'], offset: [0, -4] },
};

export const LIST_HEIGHT = 176;                      // 5.5 options — the same on every select

/** Props shared by every Select. Spread first so a caller can still override `className` etc. */
export const selectProps = {
  placement: 'bottomLeft',
  builtinPlacements: PLACEMENTS,
  listHeight: LIST_HEIGHT,
  getPopupContainer,
};
/** Props shared by every DatePicker (calendar is ~300px tall). */
export const pickerProps = {
  placement: 'bottomLeft',
  builtinPlacements: PLACEMENTS,
  getPopupContainer,
};

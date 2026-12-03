/**
 * Error codes. The server answers every failure with `{ error, code }`; `error` is written
 * for people and shown as it is. New codes go at the end.
 */
export const ERROR = {
  bad_request: { status: 400, message: 'Some details are missing or not valid.' },
  not_logged_in: { status: 401, message: 'Please log in again.' },
  login_failed: { status: 401, message: 'That email and password do not match.' },
  account_suspended: { status: 403, message: 'This account is suspended. Ask your manager.' },
  company_suspended: { status: 403, message: 'This company is suspended. Contact support.' },
  forbidden: { status: 403, message: 'You are not allowed to do this.' },
  module_off: { status: 403, message: 'This part of the app is switched off for your company.' },
  not_found: { status: 404, message: 'That was not found. It may have been removed.' },
  email_taken: { status: 409, message: 'An account with this email already exists.' },
  conflict: { status: 409, message: 'This was changed by someone else. Refresh and try again.' },
  in_progress: { status: 409, message: 'This is already being saved. Wait a moment.' },
  idempotency_reused: { status: 422, message: 'This request key was already used for something else.' },
  room_taken: { status: 409, message: 'That room is already taken for those dates.' },
  room_out_of_order: { status: 409, message: 'That room is out of order.' },
  room_number_taken: { status: 409, message: 'Another room in this property already has that number.' },
  stay_wrong_status: { status: 409, message: 'This stay can not do that in its current state.' },
  balance_due: { status: 409, message: 'The guest still owes money. Take the payment first.' },
  overpayment: { status: 409, message: 'That is more than the bill. Check the amount.' },
  shift_required: { status: 409, message: 'Open your cash shift before taking cash.' },
  shift_already_open: { status: 409, message: 'You already have an open cash shift.' },
  shift_closed: { status: 409, message: 'This cash shift is already closed.' },
  day_closed: { status: 409, message: 'That business day is closed. Use today instead.' },
  already_voided: { status: 409, message: 'This was already cancelled.' },
  owner_role_locked: { status: 409, message: 'The Owner role can not be changed or removed.' },
  last_owner: { status: 409, message: 'The company must keep at least one active owner.' },
  role_in_use: { status: 409, message: 'People still hold this role. Take it from them first.' },
  guest_id_required: { status: 400, message: "Enter the guest's ID document number." },
  meals_in_rooms_off: { status: 409, message: 'Meals in rooms are switched off in Settings.' },
  charge_to_room_off: { status: 409, message: 'Charging meals to a room is switched off in Settings.' },
  payment_method_off: { status: 400, message: 'That payment method is not accepted. Check Settings.' },
  order_empty: { status: 409, message: 'Add something to the order first.' },
  order_closed: { status: 409, message: 'This order is already closed.' },
  too_many_attempts: { status: 429, message: 'Too many tries. Wait a few minutes and try again.' },
  origin_refused: { status: 403, message: 'This address is not allowed to use the app.' },
  rules_not_accepted: { status: 400, message: 'The guest must accept the house rules before checking in.' },
  rules_email_needs_address: {
    status: 400,
    message: 'The guest has no email address. Add one, or let them sign or type their name instead.',
  },
  momo_not_available: {
    status: 503,
    message: 'MTN MoMo can not be set up on this server yet. Ask GuestsHouse support.',
  },
  momo_not_set_up: { status: 409, message: 'MTN MoMo is not connected. The owner can connect it in Settings.' },
  momo_refused: { status: 502, message: 'MTN MoMo refused the request.' },
  server_error: { status: 500, message: 'Something went wrong on our side. Try again.' },
  property_has_stays: { status: 409, message: 'Guests are staying here. Check them out first.' },
  guest_blocked: {
    status: 409,
    message: 'This guest is blocked from staying. A manager can lift the block in the guest card.',
  },
  credit_limit: { status: 409, message: 'This would take the company account over its credit limit.' },
  min_stay: { status: 409, message: 'These dates are shorter than the minimum stay for this rate.' },
  no_account: { status: 409, message: 'This stay has no company account to send the bill to.' },
  deposit_required: {
    status: 409,
    message: 'This guesthouse takes a deposit before check-in. Take the payment with the check-in.',
  },
  link_invalid: { status: 400, message: 'This link does not work any more. Ask for a new one.' },
  email_not_sent: { status: 502, message: 'The email could not be sent. Try again later.' },
  subscription_ended: {
    status: 402,
    message: 'Your subscription has ended, so nothing can be changed. The owner can pay in Settings, Plan and billing.',
  },
  plan_limit: { status: 403, message: 'Your plan does not allow more. The owner can change the plan in Settings.' },
  support_read_only: { status: 403, message: 'Support access can look, but not change anything.' },
  pin_wrong: { status: 401, message: 'That PIN is not right.' },
  pin_locked: { status: 429, message: 'Too many wrong PINs. Wait 15 minutes, or log in with your email and password.' },
  device_unknown: {
    status: 401,
    message: 'This device is not set up for quick switching. Log in with your email and password.',
  },
} as const;

export type ErrorCode = keyof typeof ERROR;

export interface ApiErrorBody {
  error: string;
  code: ErrorCode;
  /** For a bad request: which field was wrong, and why, in plain words. */
  fields?: Record<string, string>;
}

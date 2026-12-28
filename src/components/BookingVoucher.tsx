import type { BookingVoucherModel } from '../lib/booking-voucher';

export const BOOKING_VOUCHER_CSS = `
  .tv-voucher {
    box-sizing: border-box;
    width: 210mm;
    min-height: 297mm;
    margin: 0 auto;
    padding: 14mm 16mm 12mm;
    background: #fff;
    color: #0c1118;
    font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif;
  }
  .tv-voucher *, .tv-voucher *::before, .tv-voucher *::after { box-sizing: border-box; }
  .tv-voucher__top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 12px;
    border-bottom: 1px solid rgba(0, 53, 128, 0.16);
  }
  .tv-voucher__brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .tv-voucher__logo {
    width: 42px;
    height: 37px;
    object-fit: contain;
  }
  .tv-voucher__wordmark {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.03em;
    color: #003580;
  }
  .tv-voucher__kicker {
    margin: 0;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #5a6472;
    text-align: right;
  }
  .tv-voucher__ref {
    margin: 4px 0 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 16px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #003580;
    text-align: right;
  }
  .tv-voucher__title {
    margin: 16px 0 0;
    font-family: Fraunces, 'Times New Roman', serif;
    font-size: 26px;
    font-weight: 650;
    letter-spacing: -0.03em;
    line-height: 1.15;
  }
  .tv-voucher__option {
    margin: 6px 0 0;
    font-size: 13px;
    font-weight: 600;
    color: #3f4754;
  }
  .tv-voucher__grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 24px;
    margin-top: 16px;
  }
  .tv-voucher__label {
    margin: 0;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #6b7280;
  }
  .tv-voucher__value {
    margin: 4px 0 0;
    font-size: 13.5px;
    font-weight: 650;
    line-height: 1.4;
    white-space: pre-wrap;
  }
  .tv-voucher__rule {
    margin: 14px 0 0;
    border: 0;
    border-top: 1px solid rgba(15, 23, 42, 0.08);
  }
  .tv-voucher__block { margin-top: 14px; }
  .tv-voucher__muted {
    margin: 4px 0 0;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.45;
    color: #3f4754;
    white-space: pre-wrap;
  }
  .tv-voucher__facts {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .tv-voucher__foot {
    margin-top: 16px;
    padding-top: 10px;
    border-top: 1px solid rgba(0, 53, 128, 0.16);
    font-size: 10.5px;
    color: #6b7280;
  }
  .tv-voucher__cancelled {
    margin: 14px 0 0;
    padding: 10px 12px;
    border: 1px solid #9f1239;
    background: #fff1f2;
    color: #9f1239;
    font-size: 13px;
    font-weight: 700;
  }
`;

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="tv-voucher__label">{label}</p>
      <p className="tv-voucher__value">{value}</p>
    </div>
  );
}

export default function BookingVoucher({ model }: { model: BookingVoucherModel }) {
  return (
    <article className="tv-voucher" data-booking-voucher="true">
      <header className="tv-voucher__top">
        <div className="tv-voucher__brand">
          <img className="tv-voucher__logo" src={model.logoSrc} alt="" />
          <p className="tv-voucher__wordmark">Traverion</p>
        </div>
        <div>
          <p className="tv-voucher__kicker">Booking voucher</p>
          <p className="tv-voucher__ref">{model.reference}</p>
        </div>
      </header>

      {model.cancelled ? <p className="tv-voucher__cancelled">{model.cancelledNotice}</p> : null}

      <h1 className="tv-voucher__title">{model.experienceTitle}</h1>
      {model.optionLabel !== '—' ? <p className="tv-voucher__option">{model.optionLabel}</p> : null}

      <div className="tv-voucher__grid">
        <Field label="Traveler" value={model.travelerName} />
        <Field label="Booking status" value={model.bookingStatus} />
        {model.travelerPhone !== '—' ? <Field label="Traveler phone" value={model.travelerPhone} /> : null}
      </div>

      <div className="tv-voucher__facts">
        <Field label="Date" value={model.dateLabel} />
        <Field label="Time" value={model.timeLabel} />
        <Field label="Duration" value={model.durationLabel} />
        <Field label="Participants" value={model.participantsLabel} />
      </div>

      <hr className="tv-voucher__rule" />

      <section className="tv-voucher__block">
        <p className="tv-voucher__label">{model.pickupHeading}</p>
        <p className="tv-voucher__value">{model.pickupAddress}</p>
        {model.pickupInstructions !== '—' ? (
          <p className="tv-voucher__muted">{model.pickupInstructions}</p>
        ) : null}
      </section>

      <section className="tv-voucher__block">
        <p className="tv-voucher__label">Operator</p>
        <p className="tv-voucher__value">{model.operatorName}</p>
        {model.operatorContact !== '—' ? (
          <p className="tv-voucher__muted">{model.operatorContact}</p>
        ) : null}
      </section>

      <hr className="tv-voucher__rule" />

      <div className="tv-voucher__grid">
        <Field label="Payment status" value={model.paymentStatus} />
        <Field label="Total paid" value={model.totalPaid} />
      </div>

      <section className="tv-voucher__block">
        <p className="tv-voucher__label">Cancellation policy</p>
        <p className="tv-voucher__muted">{model.cancellationPolicy}</p>
      </section>

      <p className="tv-voucher__foot">
        Present this voucher to the operator. {model.supportContact}
      </p>
    </article>
  );
}

import ListingPdpCollapsible from '../ListingPdpCollapsible';

type Props = {
  description: string;
  extras?: string[];
  /** Intro sits at the start of the overview column, without a section rule. */
  asIntro?: boolean;
  heading?: string;
};

export default function TourOverview({
  description,
  extras = [],
  asIntro = false,
  heading = 'About this experience',
}: Props) {
  const text = description.trim();
  if (!text && extras.length === 0) return null;
  return (
    <section className={asIntro ? 'tv-pdp-intro' : 'tv-pdp-section'}>
      {asIntro ? null : <h2 className="tv-section-heading">{heading}</h2>}
      {text ? (
        <ListingPdpCollapsible
          textForLength={text}
          collapseAtChars={520}
          collapsedMaxHeightClass="max-h-[16.5rem]"
        >
          <p
            id="tour-overview-description"
            className="tv-tour-description text-[15px] leading-[1.7] text-[#273244] break-words [overflow-wrap:anywhere] whitespace-pre-wrap"
          >
            {text}
          </p>
        </ListingPdpCollapsible>
      ) : null}
      {extras.length > 0 ? (
        <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-[#273244]">
          {extras.map((line) => (
            <li key={line} className="break-words [overflow-wrap:anywhere]">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

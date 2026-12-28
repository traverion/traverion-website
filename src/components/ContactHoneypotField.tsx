type Props = {
  value: string;
  onChange: (value: string) => void;
};

/** Hidden field used to catch automated contact submissions. */
export default function ContactHoneypotField({ value, onChange }: Props) {
  return (
    <div aria-hidden="true" className="absolute -left-[10000px] h-0 w-0 overflow-hidden">
      <label htmlFor="company-fax">Company fax</label>
      <input
        id="company-fax"
        name="company_fax"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

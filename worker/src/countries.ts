/** Indeed/Glassdoor country map, aligned with python-jobspy's Country enum. */

export interface Country {
  names: string[];
  indeedSubdomain: string;
  indeedCountry: string;
  adzuna?: string;
}

function parseIndeed(value: string): Pick<Country, "indeedSubdomain" | "indeedCountry"> {
  const [subdomain, code] = value.split(":");
  if (code) {
    return { indeedSubdomain: subdomain, indeedCountry: code.toUpperCase() };
  }
  return { indeedSubdomain: value, indeedCountry: value.toUpperCase() };
}

function c(names: string, indeed: string, adzuna?: string): Country {
  return { names: names.split(","), ...parseIndeed(indeed), adzuna };
}

const COUNTRIES: Country[] = [
  c("argentina", "ar"),
  c("australia", "au", "au"),
  c("austria", "at", "at"),
  c("bahrain", "bh"),
  c("bangladesh", "bd"),
  c("belgium", "be", "be"),
  c("bulgaria", "bg"),
  c("brazil", "br", "br"),
  c("canada", "ca", "ca"),
  c("chile", "cl"),
  c("china", "cn"),
  c("colombia", "co"),
  c("costa rica", "cr"),
  c("croatia", "hr"),
  c("cyprus", "cy"),
  c("czech republic,czechia", "cz"),
  c("denmark", "dk"),
  c("ecuador", "ec"),
  c("egypt", "eg"),
  c("estonia", "ee"),
  c("finland", "fi"),
  c("france", "fr", "fr"),
  c("germany", "de", "de"),
  c("greece", "gr"),
  c("hong kong", "hk"),
  c("hungary", "hu"),
  c("india", "in", "in"),
  c("indonesia", "id"),
  c("ireland", "ie"),
  c("israel", "il"),
  c("italy", "it", "it"),
  c("japan", "jp"),
  c("kuwait", "kw"),
  c("latvia", "lv"),
  c("lithuania", "lt"),
  c("luxembourg", "lu"),
  c("malaysia", "malaysia:my"),
  c("malta", "malta:mt"),
  c("mexico", "mx", "mx"),
  c("morocco", "ma"),
  c("netherlands", "nl", "nl"),
  c("new zealand", "nz", "nz"),
  c("nigeria", "ng"),
  c("norway", "no"),
  c("oman", "om"),
  c("pakistan", "pk"),
  c("panama", "pa"),
  c("peru", "pe"),
  c("philippines", "ph"),
  c("poland", "pl", "pl"),
  c("portugal", "pt"),
  c("qatar", "qa"),
  c("romania", "ro"),
  c("saudi arabia", "sa"),
  c("singapore", "sg", "sg"),
  c("slovakia", "sk"),
  c("slovenia", "sl"),
  c("south africa", "za", "za"),
  c("south korea", "kr"),
  c("spain", "es", "es"),
  c("sweden", "se"),
  c("switzerland", "ch"),
  c("taiwan", "tw"),
  c("thailand", "th"),
  c("türkiye,turkey", "tr"),
  c("ukraine", "ua"),
  c("united arab emirates", "ae"),
  c("uk,united kingdom", "uk:gb", "gb"),
  c("usa,us,united states", "www:us", "us"),
  c("uruguay", "uy"),
  c("venezuela", "ve"),
  c("vietnam", "vn"),
];

const BY_NAME = new Map<string, Country>();
for (const country of COUNTRIES) {
  for (const name of country.names) {
    BY_NAME.set(name, country);
  }
}

export function resolveCountry(value: string): Country | undefined {
  return BY_NAME.get(value.trim().toLowerCase());
}

export function countryIndeedValues(): string[] {
  return COUNTRIES.map((country) => country.names[0]).sort();
}

export function isUsa(country: Country): boolean {
  return country.indeedCountry === "US";
}

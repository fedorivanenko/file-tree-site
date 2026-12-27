export type Host = {
  label: string;
  /** Creates what the site needs and puts it online. Can be run again after something went wrong. Returns the owner's token, or null if nobody is needed or it was cancelled. */
  setup(name: string): Promise<string | null>;
  /** Updates the tables and the code, and returns the address. */
  deploy(name: string): Promise<string>;
  /** Connects a domain, and returns what is left to do for it. */
  addDomain(name: string, domain: string): Promise<string>;
  /** Runs a command of this CLI where the data is. Hosts without it have a database that can be reached from here. */
  remote?(name: string, args: string[]): Promise<string>;
};

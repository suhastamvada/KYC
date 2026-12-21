/** Discussion numbers reserved for proposals published from the repository
 *  before a GitHub Discussion exists. Live discussion numbers stay outside this range. */
export const REPOSITORY_PROPOSAL_MIN = 9000;
export const REPOSITORY_PROPOSAL_MAX = 9099;

export function isRepositoryProposalNumber(number: number): boolean {
  return Number.isInteger(number) && number >= REPOSITORY_PROPOSAL_MIN && number <= REPOSITORY_PROPOSAL_MAX;
}

export type OpenRole = {
  /** Used in the address (/careers#id): lowercase words joined by hyphens. */
  id: string;
  title: string;
  /** e.g. "Remote" or "Toowong, QLD". */
  location: string;
  /** e.g. "Full-time", "Part-time" or "Contract". */
  type: string;
  summary: string;
  /** What the person will do. */
  duties: string[];
  /** What they need. */
  needs: string[];
};

/** Jobs shown on the Careers page. Add one here to publish it and delete it
 *  when it's filled; with none, the page invites people to introduce themselves.
 *
 *  {
 *    id: "course-designer",
 *    title: "Course designer",
 *    location: "Remote",
 *    type: "Contract",
 *    summary: "One or two sentences about the job.",
 *    duties: ["…"],
 *    needs: ["…"],
 *  },
 */
export const OPEN_ROLES: OpenRole[] = [];

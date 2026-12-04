import { formatContestMessage } from "../contest.formatter.js";
import { InlabsDouProvider } from "../providers/inlabs-dou.provider.js";

if (process.argv.includes("--dry-run")) {
  const provider = new InlabsDouProvider();
  const contests = await provider.fetchContests();
  console.log({
    provider: provider.name,
    fetched: contests.length,
    sample: contests.slice(0, 5).map((contest) => ({
      externalId: contest.externalId,
      title: contest.title,
      organ: contest.organ,
      url: contest.url
    }))
  });

  if (contests[0]) {
    console.log("\nSample WhatsApp message:\n");
    console.log(formatContestMessage(contests[0]));
  }
} else {
  const { contestService } = await import("../contest.service.js");
  const result = await contestService.poll();
  console.log(result);
}

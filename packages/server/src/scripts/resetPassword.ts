import "dotenv/config";
import { readFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma.js";
import { getDefaultVenue } from "../lib/venue.js";

interface ResetAnswers {
  adminEmail: string;
  adminPassword: string;
}

function loadAnswers(): ResetAnswers {
  const argPath = process.argv[2];
  if (argPath) {
    return JSON.parse(readFileSync(argPath, "utf-8")) as ResetAnswers;
  }
  if (process.env.PLAYPLAY_RESET_ANSWERS) {
    return JSON.parse(process.env.PLAYPLAY_RESET_ANSWERS) as ResetAnswers;
  }
  throw new Error(
    "No answers provided. Pass a JSON file path as the first argument or set PLAYPLAY_RESET_ANSWERS.",
  );
}

// `--info` prints the current venue name + login email so the interactive
// front-end can show/prefill them. Throws if PlayPlay isn't configured yet.
async function info() {
  const { id } = await getDefaultVenue();
  const venue = await prisma.venue.findUnique({
    where: { id },
    select: { name: true, email: true },
  });
  if (!venue) throw new Error("No venues found in database");
  console.log(JSON.stringify({ venueName: venue.name, email: venue.email }));
}

async function apply() {
  const answers = loadAnswers();
  const { id } = await getDefaultVenue();
  const passwordHash = await bcrypt.hash(answers.adminPassword, 10);
  const venue = await prisma.venue.update({
    where: { id },
    data: { email: answers.adminEmail, passwordHash },
  });
  console.log(JSON.stringify({ ok: true, venueId: venue.id, email: venue.email }));
}

const mode = process.argv.includes("--info") ? info : apply;

mode()
  .catch((err) => {
    // getDefaultVenue throws "No venues found in database" when unconfigured —
    // surface it cleanly so the front-end can show a friendly message.
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

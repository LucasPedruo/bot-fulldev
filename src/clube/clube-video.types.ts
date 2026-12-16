export type ClubeVideoSpeaker = {
  name: string;
  role: string;
};

// Mirrors clube-luta.data.ts on the site (ClubeLutaVideo), served as JSON at /api/clube/videos.
export type ClubeVideo = {
  id: string;
  title: string;
  description: string;
  date: string;
  url: string;
  tags?: string[];
  speaker?: ClubeVideoSpeaker;
};

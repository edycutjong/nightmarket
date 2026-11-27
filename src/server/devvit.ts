// Devvit adapters for the market's two ports. Kept thin: all logic lives in market.ts (tested with fakes).
import { reddit, redis, context } from "@devvit/web/server";
import type { KV, RedditPort } from "./market.ts";

export const kv: KV = redis as unknown as KV;

export function redditPort(): RedditPort {
  const subredditName = context.subredditName;
  return {
    async submitPost({ title, postData, entry }) {
      const post = await reddit.submitCustomPost({ subredditName, title, entry, postData: postData as never });
      return { id: post.id };
    },
    async findPost(prefix) {
      const posts = await reddit.getNewPosts({ subredditName, limit: 25, pageSize: 25 }).all();
      return posts.find((p) => p.title.startsWith(prefix))?.id;
    },
    async setPostFlair(postId, text) {
      await reddit.setPostFlair({ subredditName, postId: postId as `t3_${string}`, text });
    },
    async setUserFlair(username, text) {
      await reddit.setUserFlair({ subredditName, username, text });
    },
    async comment(postId, text) {
      const c = await reddit.submitComment({ id: postId as `t3_${string}`, text, runAs: "APP" });
      return { id: c.id };
    },
  };
}

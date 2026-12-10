import type { APIRoute } from 'astro';
import { blogPosts, type BlogImage } from '../../../lib/blog-posts';

export function getStaticPaths() {
  return blogPosts({ includeImported: true }).flatMap(post => {
    const images: { params: { slug: string; image: string }; props: { image: BlogImage } }[] = post.blocks.flatMap((block, i) => block.type === 'image'
      ? [{ params: { slug: post.slug, image: String(i) }, props: { image: block } }]
      : []);
    if (post.cover) images.push({ params: { slug: post.slug, image: 'cover' }, props: { image: post.cover } });
    return images;
  });
}

export const GET: APIRoute = ({ props }) => {
  const image = props.image as BlogImage;
  return new Response(Buffer.from(image.data.split(',')[1], 'base64'), {
    headers: { 'Content-Type': 'image/webp' },
  });
};

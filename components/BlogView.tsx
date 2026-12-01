'use client';

import React, { useState } from 'react';
import { BlogPost, CategoryFilter } from '@/types/blog';
import { Header } from './Header';
import { Hero } from './Hero';
import { CategoryBar } from './CategoryBar';
import { FeaturedPost } from './FeaturedPost';
import { PostGrid } from './PostGrid';
import { ServicesSection } from './ServicesSection';
import { PortfolioSection } from './PortfolioSection';
import { ContactSection } from './ContactSection';
import { Footer } from './Footer';
import { ContactModal } from './ContactModal';

interface BlogViewProps {
  initialFeaturedPost?: BlogPost | null;
  initialGridPosts: BlogPost[];
  isSanityConnected: boolean;
}

export const BlogView: React.FC<BlogViewProps> = ({
  initialFeaturedPost,
  initialGridPosts,
  isSanityConnected,
}) => {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('ALL');
  const [featuredPost] = useState<BlogPost | null>(initialFeaturedPost || null);
  const [gridPosts] = useState<BlogPost[]>(initialGridPosts);

  // Contact Modal State
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [contactServicePrefill, setContactServicePrefill] = useState<string>('General Inquiry');

  const handleOpenContactModal = (servicePrefill?: string) => {
    if (servicePrefill) {
      setContactServicePrefill(servicePrefill);
    }
    setContactModalOpen(true);
  };

  // Combine featuredPost and gridPosts (deduplicated) so the newest/featured post
  // also appears in its matching category filter and in the full dispatches grid.
  const allPosts: BlogPost[] = featuredPost
    ? [featuredPost, ...gridPosts.filter((p) => p._id !== featuredPost._id)]
    : gridPosts;

  // Filter posts based on active category
  const filteredGridPosts =
    activeCategory === 'ALL'
      ? allPosts
      : allPosts.filter((post) => {
          const cat = (post.category || '').toUpperCase().trim();
          const target = activeCategory.toUpperCase().trim();
          return cat === target || cat.includes(target) || target.includes(cat);
        });

  return (
    <div className="min-h-screen bg-white text-neutral-900 flex flex-col w-full selection:bg-[#e8dfd8] selection:text-neutral-900 overflow-x-hidden">
      {/* 1. Full-width Responsive Header */}
      <Header onOpenContactModal={() => handleOpenContactModal('General Inquiry')} />

      {/* 2. Latest Blog: HiAnime-style Spotlight Slider */}
      {featuredPost && (
        <FeaturedPost
          post={featuredPost}
          allPosts={[featuredPost, ...gridPosts]}
        />
      )}

      {/* 3. Trending Section: HiAnime-style Ranked Carousel */}
      {((featuredPost ? 1 : 0) + gridPosts.length > 0) && (
        <Hero
          posts={featuredPost ? [featuredPost, ...gridPosts] : gridPosts}
        />
      )}

      {/* 4. Category Submenu ("Browse the blog :") */}
      <CategoryBar
        activeCategory={activeCategory}
        onSelectCategory={setActiveCategory}
      />

      {/* 5. 3-Column Post Grid */}
      <PostGrid
        posts={filteredGridPosts}
      />

      {/* 6. Dedicated Services Section */}
      <ServicesSection onOpenContact={(srv) => handleOpenContactModal(srv)} />

      {/* 7. Dedicated Portfolio Section */}
      <PortfolioSection onOpenContact={(proj) => handleOpenContactModal(`Portfolio: ${proj}`)} />

      {/* 8. Dedicated Contact & Newsletter Section */}
      <ContactSection onOpenContactModal={() => handleOpenContactModal('General Inquiry')} />

      {/* 9. Footer */}
      <Footer />

      {/* Client Contact Inquiry Modal */}
      <ContactModal
        isOpen={contactModalOpen}
        onClose={() => setContactModalOpen(false)}
        initialService={contactServicePrefill}
      />
    </div>
  );
};

import React, { useState } from 'react';
import { X } from 'lucide-react';
import { getRecentCerts, removeRecentCert } from '../utils/recentCerts';

const RecentCerts = ({ onSelect, title = 'Recently viewed' }) => {
  const [items, setItems] = useState(getRecentCerts);

  if (items.length === 0) return null;

  const handleRemove = (id) => {
    removeRecentCert(id);
    setItems(getRecentCerts());
  };

  return (
    <div className="w-full max-w-md mt-4">
      <p className="text-xs text-zinc-500 mb-2">{title}</p>
      <ul className="flex flex-wrap justify-center gap-2">
        {items.map((c) => (
          <li
            key={c.id}
            className="flex items-center rounded-full bg-white/[0.03] border border-white/[0.08] text-xs text-zinc-300"
          >
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              className="cursor-pointer pl-3 pr-2 py-1.5 hover:text-white transition-colors"
            >
              @{c.user}
            </button>
            <button
              type="button"
              onClick={() => handleRemove(c.id)}
              aria-label={`Remove @${c.user} from recent`}
              className="cursor-pointer pr-2 py-1.5 text-zinc-500 hover:text-white transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default RecentCerts;

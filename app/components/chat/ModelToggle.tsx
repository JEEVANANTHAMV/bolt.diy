import { classNames } from '~/utils/classNames';
import type { ProviderInfo } from '~/types/model';

interface ModelToggleProps {
  model?: string;
  setModel?: (model: string) => void;
  provider?: ProviderInfo;
  setProvider?: (provider: ProviderInfo) => void;
  providerList?: ProviderInfo[];
}

const OPTIONS = [
  {
    value: 'forjinn-fast',
    label: 'Fast',
    icon: 'i-ph:lightning-fill',
    hint: 'Quick responses — great for everyday building',
  },
  {
    value: 'forjinn-powerful',
    label: 'Powerful',
    icon: 'i-ph:brain-fill',
    hint: 'Deeper reasoning — best for complex apps',
  },
];

/**
 * Forjinn's curated model picker: a simple Fast | Powerful segmented control.
 * Both models are free, company-hosted vLLM endpoints, so there is no API key to manage.
 */
export function ModelToggle({ model, setModel, provider, setProvider, providerList }: ModelToggleProps) {
  const ensureForjinnProvider = () => {
    if (provider?.name !== 'Forjinn' && setProvider && providerList) {
      const forjinn = providerList.find((p) => p.name === 'Forjinn');

      if (forjinn) {
        setProvider(forjinn);
      }
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1 p-1 rounded-lg bg-bolt-elements-background-depth-2 border border-bolt-elements-borderColor w-fit">
        {OPTIONS.map((opt) => {
          const active = model === opt.value;

          return (
            <button
              key={opt.value}
              type="button"
              title={opt.hint}
              onClick={() => {
                ensureForjinnProvider();
                setModel?.(opt.value);
              }}
              className={classNames(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors',
                active
                  ? 'bg-accent-500 text-white'
                  : 'text-bolt-elements-textSecondary hover:text-bolt-elements-textPrimary hover:bg-bolt-elements-background-depth-3',
              )}
            >
              <div className={classNames(opt.icon, 'text-base')} />
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

Mark says:

I'd like to strategise with you, on the topic of the end goals of this project.

This is the genesis block of this project.

My aim is to make a money making machine based on alternative data sources (youtube videos transcriptions, reddit, polymarket and more new alt data sources) and some traditional data sources like ticker prices for validation purposes and potent statistical or ML models that would give us clear signals, since we can backfill data from nearly all these sources and check with the ticker price in various windows of time.

The scope of the project will be limited but we have to come up with a working vertical, where raw data (for now maybe youtube only, lets explore potential better data points) is ingested, analyzed, aggregated in time series rolling window (accuracy 7d, 30d, 90d, 190d etc, hit/miss with prediction in 7d, 30d, 90d, 180d etc, market volatility if we can get and bunch of other metrics), features are then created based on this data, and ML and statistics run on these features and aggregations to find real patterns that give buy and sell signals.

Some points:

- I've chosen Temporal to build the data pipelines and potentially some state machines since it's easy to develop locally and seems to comply with Workflow petri nets requirements and in production, could be quite scalable.
- For chouce LLM, I'm opting for local LLMs like mistral on Ollama, since otherwise LLM would be a significant cost and I think simpler models can do a better job than cloud LLMs on sentiment extraction and ticker price extractions.
- I'd like to have pretty good jupyter notebooks with some stats (mostly time series, but also things like most accurate channels, hit/miss etc) with diagrams that would be useful for a data scientist/financial analyst to see
- My knowledge of ML algorithms is limited, regressions and decision trees is the best I know so far, but there are new Temporal algorithsm (eg: TGCN) and old schools ones that could work to find patterns. 


Approach:
I want us to walk back from the goal that I set, and start defining the various layers and components that must be in place for this Alpha machine to work. Once we have an idea, we start walking forward from raw data gathering to aggregations, features, notebooks, statustics and ML and signals.

The result of this work we have now will be a strategy document with Epics, and each epic with phases.

Then we will use the superpower:brainstorm to brain storm through each phase, and create the tasks and the tests.

We should have tests or their geneeral outline for each of the steps of raw data gathering to aggregations, features, notebooks, statustics and ML and signal genration.

I don't entirely know what the alpha will be generated from, my thesis is, there is alt information that is not as quickly       
  analyzed as the traditional ones which might contain a lot of alpha, on an earlier research, I found channels like Ticker Symbol You to be very accurate for example, so perhaps some strategies          
  around the statistics of the channels too.                               

    "There's signal in under-analyzed alt data. I don't know exactly what patterns have alpha. Build infrastructure to capture, track, and let ML surface what's statistically significant."                  

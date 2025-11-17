function quizApp() {
    return {
        // State variables
        questions: [],
        currentIndex: 0,
        selectedAnswer: null,
        answered: false,
        score: 0,
        quizOver: false,
        loading: true,
        loadError: false,

        // Getter for the current question
        get currentQuestion() {
            return this.questions[this.currentIndex];
        },
        
        // Helper: Shuffle array
        shuffleArray(array) {
            for (let i = array.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [array[i], array[j]] = [array[j], array[i]];
            }
            return array;
        },

        // Helper: Reset question state
        resetQuestionState() {
            this.selectedAnswer = null;
            this.answered = false;
        },

        // Function to save the current state to localStorage
        saveState() {
            if (!this.loading) {
                localStorage.setItem('quizState', JSON.stringify({
                    questions: this.questions,
                    index: this.currentIndex,
                    score: this.score
                }));
            }
        },

        // Function to set up the watchers
        setupWatchers() {
            this.$watch('currentIndex', () => {
                this.resetQuestionState();
                this.saveState();
            });
            this.$watch('score', () => this.saveState());
        },

        // Function to start a brand new, shuffled quiz
        async startNewQuiz() {
            this.loading = true;
            this.loadError = false;
            try {
                const response = await fetch('data/questions_verified.json');
                if (!response.ok) throw new Error('Network response was not ok');
                let data = await response.json();
                
                this.questions = this.shuffleArray(data);
                this.currentIndex = 0;
                this.score = 0;
                this.loading = false;
                
                this.saveState();
                this.setupWatchers();

            } catch (error) {
                console.error('Error loading quiz data:', error);
                this.loadError = true;
                this.loading = false;
            }
        },

        // MODIFIED: init() is now async and awaits startNewQuiz()
        async init() {
            const savedState = localStorage.getItem('quizState');

            if (savedState) {
                try {
                    const data = JSON.parse(savedState);
                    this.questions = data.questions;
                    this.currentIndex = data.index; // This value is now correctly loaded
                    this.score = data.score;
                    this.loading = false;
                    
                    this.setupWatchers();

                } catch (e) {
                    console.error("Failed to parse saved state, starting new quiz.", e);
                    localStorage.removeItem('quizState');
                    await this.startNewQuiz(); // Added await
                }
            } else {
                await this.startNewQuiz(); // Added await
            }
        },

        // Select an answer
        selectAnswer(index) {
            if (this.answered) return;
            this.selectedAnswer = index;
        },

        // Submit the answer
        submitAnswer() {
            if (this.selectedAnswer === null) return;
            this.answered = true;
            if (this.selectedAnswer === this.currentQuestion.answerIndex) {
                this.score++; 
            }
        },

        // Go to the next question
        nextQuestion() {
            if (this.currentIndex + 1 < this.questions.length) {
                this.currentIndex++; 
            } else {
                this.quizOver = true;
            }
        },

        // restartQuiz() now clears storage and calls startNewQuiz
        async restartQuiz() { // Made async
            if (this.quizOver) {
                this.quizOver = false;
            }
            localStorage.removeItem('quizState');
            await this.startNewQuiz(); // Use await
        }
    };
}